const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const { supabase } = require('../db');
const { authenticateJWT } = require('./auth');
const { notifyChange } = require('../syncEmitter');

const semDeptFilePath = path.join(__dirname, '../data/semester_departments.json');
const extraSemFilePath = path.join(__dirname, '../data/extra_department_semesters.json');
const EXTRA_SEMESTERS_SETTINGS_KEY = 'extra_department_semesters';

const loadSemDeptMap = () => {
  try {
    if (fs.existsSync(semDeptFilePath)) {
      return JSON.parse(fs.readFileSync(semDeptFilePath, 'utf8'));
    }
  } catch (e) { }
  return {};
};

const saveSemDeptMap = (map) => {
  try {
    const dir = path.dirname(semDeptFilePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(semDeptFilePath, JSON.stringify(map, null, 2), 'utf8');
  } catch (e) { }
};

const readLocalExtraSemesters = () => {
  try {
    if (fs.existsSync(extraSemFilePath)) {
      const parsed = JSON.parse(fs.readFileSync(extraSemFilePath, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) { }
  return [];
};

const writeLocalExtraSemesters = (list) => {
  try {
    const dir = path.dirname(extraSemFilePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(extraSemFilePath, JSON.stringify(list || [], null, 2), 'utf8');
  } catch (e) { }
};

const loadExtraSemesters = async () => {
  const localList = readLocalExtraSemesters();
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('value')
      .eq('key', EXTRA_SEMESTERS_SETTINGS_KEY)
      .maybeSingle();

    if (!error && data && data.value) {
      const remoteList = JSON.parse(data.value);
      if (Array.isArray(remoteList)) {
        writeLocalExtraSemesters(remoteList);
        return remoteList;
      }
    }
  } catch (e) { }
  return localList;
};

const saveExtraSemesters = async (list) => {
  const cleanList = Array.isArray(list) ? list : [];
  writeLocalExtraSemesters(cleanList);
  try {
    await supabase
      .from('settings')
      .upsert({ key: EXTRA_SEMESTERS_SETTINGS_KEY, value: JSON.stringify(cleanList) }, { onConflict: 'key' });
  } catch (e) { }
  return cleanList;
};

const isUniqueViolationError = (error) => {
  if (!error) return false;
  const msg = String(error.message || '');
  return error.code === '23505' || /duplicate key|unique constraint/i.test(msg);
};

const isMissingDepartmentColumnError = (error) => {
  if (!error) return false;
  const msg = String(error.message || '');
  return (error.code === 'PGRST204' || error.code === '42703') && /department/i.test(msg);
};

const normalizeDeptKey = (dept) => {
  const clean = String(dept || '').trim().toLowerCase();
  if (!clean) return '';
  try {
    const deptsPath = path.join(__dirname, '../data/departments.json');
    if (fs.existsSync(deptsPath)) {
      const list = JSON.parse(fs.readFileSync(deptsPath, 'utf8'));
      if (Array.isArray(list)) {
        const match = list.find(d =>
          String(d.name || '').trim().toLowerCase() === clean ||
          String(d.code || '').trim().toLowerCase() === clean ||
          String(d.short_name || d.shortName || '').trim().toLowerCase() === clean
        );
        if (match) {
          return String(match.code || match.name || clean).trim().toLowerCase();
        }
      }
    }
  } catch (e) { }
  return clean;
};

const sortSemestersList = (list) => {
  return (list || []).sort((a, b) => {
    const semNumA = String(a.semester_number || a.id || '').trim();
    const semNumB = String(b.semester_number || b.id || '').trim();
    const digitsA = parseInt(semNumA.replace(/\D/g, ''), 10);
    const digitsB = parseInt(semNumB.replace(/\D/g, ''), 10);

    if (!isNaN(digitsA) && !isNaN(digitsB) && digitsA !== digitsB) {
      return digitsA - digitsB;
    }
    const cmp = semNumA.localeCompare(semNumB, undefined, { numeric: true, sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    return String(a.department || '').localeCompare(String(b.department || ''), undefined, { sensitivity: 'base' });
  });
};

// Admin check middleware
const requireAdmin = (req, res, next) => {
  if (req.user && req.user.role === 'admin') {
    next();
  } else {
    res.status(403).json({ error: 'Access denied. Admins only' });
  }
};

// GET /api/semesters - Fetch all semesters from Supabase DB (Authenticated users)
router.get('/', authenticateJWT, async (req, res) => {
  try {
    const [{ data, error }, extraList] = await Promise.all([
      supabase
        .from('semesters')
        .select('*')
        .order('semester_number', { ascending: true }),
      loadExtraSemesters()
    ]);

    if (error) {
      console.error('Supabase fetch semesters error:', error);
      return res.status(500).json({ error: error.message });
    }

    const deptMap = loadSemDeptMap();
    const enrichedDbList = (data || []).map(item => {
      const idKey = String(item.id);
      const numKey = String(item.semester_number);
      return {
        ...item,
        department: item.department || deptMap[idKey] || deptMap[numKey] || ''
      };
    });

    const combined = sortSemestersList([...enrichedDbList, ...extraList]);
    res.json(combined);
  } catch (err) {
    console.error('Server error fetching semesters:', err);
    res.status(500).json({ error: 'Failed to fetch semesters from database' });
  }
});

const normalizeAndValidateTermType = (rawTerm) => {
  if (!rawTerm) return 'Odd';
  const clean = String(rawTerm).trim().toLowerCase();
  if (clean === 'odd' || clean === 'odd term') return 'Odd';
  if (clean === 'even' || clean === 'even term') return 'Even';
  return null;
};

// POST /api/semesters - Add new semester to Supabase DB (allows same semester number for different departments)
router.post('/', authenticateJWT, requireAdmin, async (req, res) => {
  const { semester_number, semNumber, semester_display_name, name, term_type, term, department, program } = req.body;

  const numVal = parseInt(String(semester_number || semNumber || '1').replace(/\D/g, ''), 10) || 1;
  const nameVal = String(semester_display_name || name || `Semester ${numVal}`).trim();
  const termVal = normalizeAndValidateTermType(term_type || term);
  const deptVal = String(department || program || '').trim();
  const deptKey = normalizeDeptKey(deptVal);

  if (!termVal) {
    return res.status(400).json({ error: `Invalid Term Type '${term_type || term}'. Allowed values are 'Odd', 'Even', 'Odd Term', or 'Even Term'.` });
  }

  try {
    const [{ data: existingDb }, extraList] = await Promise.all([
      supabase
        .from('semesters')
        .select('id, semester_number, semester_display_name, department')
        .eq('semester_number', numVal),
      loadExtraSemesters()
    ]);

    const deptMap = loadSemDeptMap();
    const existingAll = [
      ...(existingDb || []).map(item => ({
        ...item,
        department: item.department || deptMap[String(item.id)] || deptMap[String(item.semester_number)] || ''
      })),
      ...extraList
    ];

    const duplicateInSameDept = existingAll.find(item => {
      if (normalizeDeptKey(item.department) !== deptKey) return false;
      return Number(item.semester_number) === numVal ||
        String(item.semester_display_name || '').trim().toLowerCase() === nameVal.toLowerCase();
    });

    if (duplicateInSameDept) {
      return res.status(400).json({
        error: `Semester with code/number '${numVal}' already exists for ${deptVal || 'this department'}!`
      });
    }

    const insertObj = {
      semester_number: numVal,
      semester_display_name: nameVal,
      term_type: termVal,
      ...(deptVal ? { department: deptVal } : {})
    };

    let { data, error } = await supabase
      .from('semesters')
      .insert([insertObj])
      .select()
      .single();

    if (error && isMissingDepartmentColumnError(error)) {
      const { department: _omitDept, ...fallbackInsert } = insertObj;
      ({ data, error } = await supabase
        .from('semesters')
        .insert([fallbackInsert])
        .select()
        .single());
    }

    if (error) {
      // If DB enforces a unique constraint on semester_number, persist department-specific record in fallback store
      if (isUniqueViolationError(error)) {
        const extraSem = {
          id: `sem_dept_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          semester_number: numVal,
          semester_display_name: nameVal,
          term_type: termVal,
          department: deptVal,
          created_at: new Date().toISOString()
        };
        await saveExtraSemesters([...extraList, extraSem]);
        notifyChange('SEMESTERS_CHANGED', { action: 'add', semester: extraSem });
        return res.status(201).json({ message: 'Semester added successfully', semester: extraSem });
      }
      console.error('Supabase insert semester error:', error);
      return res.status(400).json({ error: error.message });
    }

    if (deptVal) {
      deptMap[String(data.id)] = deptVal;
      if (!deptMap[String(numVal)]) {
        deptMap[String(numVal)] = deptVal;
      }
      saveSemDeptMap(deptMap);
      data.department = deptVal;
    }

    notifyChange('SEMESTERS_CHANGED', { action: 'add', semester: data });
    res.status(201).json({ message: 'Semester added to Supabase DB successfully', semester: data });
  } catch (err) {
    console.error('Server error adding semester:', err);
    res.status(500).json({ error: 'Server error adding semester to database' });
  }
});

// PUT /api/semesters/:id - Update semester in Supabase DB (or extra department-specific store)
router.put('/:id', authenticateJWT, requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { semester_number, semNumber, semester_display_name, name, term_type, term, department, program } = req.body;

  const updateObj = {};
  if (semester_number !== undefined || semNumber !== undefined) {
    updateObj.semester_number = parseInt(String(semester_number || semNumber || '1').replace(/\D/g, ''), 10) || 1;
  }
  if (semester_display_name !== undefined || name !== undefined) {
    updateObj.semester_display_name = String(semester_display_name || name || '').trim();
  }
  if (term_type !== undefined || term !== undefined) {
    const validTerm = normalizeAndValidateTermType(term_type || term);
    if (!validTerm) {
      return res.status(400).json({ error: `Invalid Term Type '${term_type || term}'. Allowed values are 'Odd', 'Even', 'Odd Term', or 'Even Term'.` });
    }
    updateObj.term_type = validTerm;
  }

  try {
    const [{ data: allDbSems }, extraList] = await Promise.all([
      supabase.from('semesters').select('*'),
      loadExtraSemesters()
    ]);

    const deptMap = loadSemDeptMap();
    const extraIdx = extraList.findIndex(item => String(item.id) === String(id));
    const dbCurrent = (allDbSems || []).find(item => String(item.id) === String(id));
    const currentItem = extraIdx !== -1 ? extraList[extraIdx] : dbCurrent;

    if (!currentItem) {
      return res.status(404).json({ error: 'Semester not found' });
    }

    const nextNum = updateObj.semester_number !== undefined ? updateObj.semester_number : currentItem.semester_number;
    const nextName = updateObj.semester_display_name !== undefined ? updateObj.semester_display_name : currentItem.semester_display_name;
    const currentDept = currentItem.department || deptMap[String(id)] || deptMap[String(currentItem.semester_number)] || '';
    const nextDept = (department !== undefined || program !== undefined)
      ? String(department || program || '').trim()
      : currentDept;
    const nextDeptKey = normalizeDeptKey(nextDept);

    const existingAll = [
      ...(allDbSems || []).map(item => ({
        ...item,
        department: item.department || deptMap[String(item.id)] || deptMap[String(item.semester_number)] || ''
      })),
      ...extraList
    ];

    const duplicateInSameDept = existingAll.find(item => {
      if (String(item.id) === String(id)) return false;
      if (normalizeDeptKey(item.department) !== nextDeptKey) return false;
      return Number(item.semester_number) === Number(nextNum) ||
        String(item.semester_display_name || '').trim().toLowerCase() === String(nextName || '').trim().toLowerCase();
    });

    if (duplicateInSameDept) {
      return res.status(400).json({
        error: `Semester with code/number '${nextNum}' already exists for ${nextDept || 'this department'}!`
      });
    }

    if (extraIdx !== -1) {
      const updatedExtra = {
        ...extraList[extraIdx],
        ...updateObj,
        department: nextDept
      };
      const nextExtraList = [...extraList];
      nextExtraList[extraIdx] = updatedExtra;
      await saveExtraSemesters(nextExtraList);
      notifyChange('SEMESTERS_CHANGED', { action: 'update', semester: updatedExtra });
      return res.json({ message: 'Semester updated successfully', semester: updatedExtra });
    }

    const dbUpdateObj = {
      ...updateObj,
      ...((department !== undefined || program !== undefined) ? { department: nextDept } : {})
    };

    let { data, error } = await supabase
      .from('semesters')
      .update(dbUpdateObj)
      .eq('id', id)
      .select()
      .single();

    if (error && isMissingDepartmentColumnError(error)) {
      const { department: _omitDept, ...fallbackUpdate } = dbUpdateObj;
      ({ data, error } = await supabase
        .from('semesters')
        .update(fallbackUpdate)
        .eq('id', id)
        .select()
        .single());
    }

    if (error) {
      if (isUniqueViolationError(error)) {
        const migratedExtra = {
          id: String(id),
          semester_number: Number(nextNum),
          semester_display_name: nextName,
          term_type: updateObj.term_type || currentItem.term_type || 'Odd',
          department: nextDept,
          created_at: currentItem.created_at || new Date().toISOString()
        };
        await supabase.from('semesters').delete().eq('id', id);
        await saveExtraSemesters([...extraList, migratedExtra]);
        notifyChange('SEMESTERS_CHANGED', { action: 'update', semester: migratedExtra });
        return res.json({ message: 'Semester updated successfully', semester: migratedExtra });
      }
      console.error('Supabase update semester error:', error);
      return res.status(400).json({ error: error.message });
    }

    if (department !== undefined || program !== undefined) {
      deptMap[String(id)] = nextDept;
      if (updateObj.semester_number && !deptMap[String(updateObj.semester_number)]) {
        deptMap[String(updateObj.semester_number)] = nextDept;
      }
      saveSemDeptMap(deptMap);
      if (data) data.department = nextDept;
    }

    notifyChange('SEMESTERS_CHANGED', { action: 'update', semester: data });
    res.json({ message: 'Semester updated in Supabase DB successfully', semester: data });
  } catch (err) {
    console.error('Server error updating semester:', err);
    res.status(500).json({ error: 'Server error updating semester in database' });
  }
});

// DELETE /api/semesters/:id - Delete semester from Supabase DB or extra store
router.delete('/:id', authenticateJWT, requireAdmin, async (req, res) => {
  const { id } = req.params;

  try {
    const extraList = await loadExtraSemesters();
    const isExtra = extraList.some(item => String(item.id) === String(id));

    if (isExtra) {
      const filteredExtra = extraList.filter(item => String(item.id) !== String(id));
      await saveExtraSemesters(filteredExtra);
    } else {
      const { error } = await supabase
        .from('semesters')
        .delete()
        .eq('id', id);

      if (error) {
        console.error('Supabase delete semester error:', error);
        return res.status(400).json({ error: error.message });
      }
    }

    const deptMap = loadSemDeptMap();
    delete deptMap[id];
    saveSemDeptMap(deptMap);

    notifyChange('SEMESTERS_CHANGED', { action: 'delete', id });
    res.json({ message: 'Semester deleted from Supabase DB successfully' });
  } catch (err) {
    console.error('Server error deleting semester:', err);
    res.status(500).json({ error: 'Server error deleting semester from database' });
  }
});

// POST /api/semesters/bulk - Bulk add semesters into Supabase DB (department-scoped uniqueness)
router.post('/bulk', authenticateJWT, requireAdmin, async (req, res) => {
  const { semesters } = req.body;
  if (!Array.isArray(semesters) || semesters.length === 0) {
    return res.status(400).json({ error: 'Semesters array is required' });
  }

  try {
    const [{ data: existingData, error: fetchErr }, extraList] = await Promise.all([
      supabase.from('semesters').select('*'),
      loadExtraSemesters()
    ]);

    if (fetchErr) {
      console.error('Supabase fetch semesters error during bulk insert:', fetchErr);
      return res.status(500).json({ error: fetchErr.message });
    }

    const deptMap = loadSemDeptMap();
    const existingSemesters = [
      ...(existingData || []).map(item => ({
        ...item,
        department: item.department || deptMap[String(item.id)] || deptMap[String(item.semester_number)] || ''
      })),
      ...extraList
    ];
    const nextExtraList = [...extraList];
    const insertedSemesters = [];
    const skippedSemesters = [];
    let extraChanged = false;
    let deptMapChanged = false;

    for (const sem of semesters) {
      const numVal = parseInt(String(sem.semester_number || sem.semNumber || '1').replace(/\D/g, ''), 10) || 1;
      const nameVal = String(sem.semester_display_name || sem.name || `Semester ${numVal}`).trim();
      const termVal = normalizeAndValidateTermType(sem.term_type || sem.term);
      const deptVal = String(sem.department || sem.program || '').trim();
      const deptKey = normalizeDeptKey(deptVal);

      if (!termVal) {
        return res.status(400).json({ error: `Invalid Term Type '${sem.term_type || sem.term}' for ${nameVal}. Allowed values are 'Odd', 'Even', 'Odd Term', or 'Even Term'.` });
      }

      const isDuplicateInDb = existingSemesters.some(e =>
        normalizeDeptKey(e.department) === deptKey &&
        (Number(e.semester_number) === numVal || (e.semester_display_name && e.semester_display_name.toLowerCase() === nameVal.toLowerCase()))
      );
      const isDuplicateInBatch = insertedSemesters.some(i =>
        normalizeDeptKey(i.department) === deptKey &&
        (Number(i.semester_number) === numVal || (i.semester_display_name && i.semester_display_name.toLowerCase() === nameVal.toLowerCase()))
      );

      if (isDuplicateInDb || isDuplicateInBatch) {
        skippedSemesters.push(nameVal);
        continue;
      }

      const insertObj = {
        semester_number: numVal,
        semester_display_name: nameVal,
        term_type: termVal,
        ...(deptVal ? { department: deptVal } : {})
      };

      let { data: inserted, error: insertErr } = await supabase
        .from('semesters')
        .insert([insertObj])
        .select()
        .single();

      if (insertErr && isMissingDepartmentColumnError(insertErr)) {
        const { department: _omitDept, ...fallbackInsert } = insertObj;
        ({ data: inserted, error: insertErr } = await supabase
          .from('semesters')
          .insert([fallbackInsert])
          .select()
          .single());
      }

      if (insertErr) {
        if (isUniqueViolationError(insertErr)) {
          const extraSem = {
            id: `sem_dept_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            semester_number: numVal,
            semester_display_name: nameVal,
            term_type: termVal,
            department: deptVal,
            created_at: new Date().toISOString()
          };
          nextExtraList.push(extraSem);
          extraChanged = true;
          insertedSemesters.push(extraSem);
          existingSemesters.push(extraSem);
        } else {
          console.error('Error inserting semester row in bulk:', insertErr);
        }
      } else if (inserted) {
        if (deptVal) {
          deptMap[String(inserted.id)] = deptVal;
          if (!deptMap[String(numVal)]) deptMap[String(numVal)] = deptVal;
          deptMapChanged = true;
          inserted.department = deptVal;
        }
        insertedSemesters.push(inserted);
        existingSemesters.push(inserted);
      }
    }

    if (deptMapChanged) saveSemDeptMap(deptMap);
    if (extraChanged) await saveExtraSemesters(nextExtraList);

    notifyChange('SEMESTERS_CHANGED', { action: 'bulk_add', inserted: insertedSemesters });
    return res.status(201).json({
      message: `Successfully imported ${insertedSemesters.length} new semester(s)`,
      inserted: insertedSemesters,
      skippedCount: skippedSemesters.length
    });
  } catch (err) {
    console.error('Server error bulk adding semesters:', err);
    return res.status(500).json({ error: 'Server error bulk adding semesters to database' });
  }
});

// POST /api/semesters/bulk-delete - Delete multiple semesters from Supabase DB or extra store
router.post('/bulk-delete', authenticateJWT, requireAdmin, async (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'Ids array is required' });
  }

  try {
    const idSet = new Set(ids.map(id => String(id)));
    const extraList = await loadExtraSemesters();
    const extraToDelete = extraList.filter(item => idSet.has(String(item.id)));
    const dbIds = ids.filter(id => !extraToDelete.some(e => String(e.id) === String(id)));

    if (extraToDelete.length > 0) {
      await saveExtraSemesters(extraList.filter(item => !idSet.has(String(item.id))));
    }

    let deletedDbCount = 0;
    if (dbIds.length > 0) {
      const { data, error } = await supabase
        .from('semesters')
        .delete()
        .in('id', dbIds)
        .select();

      if (error) {
        console.error('Supabase bulk delete semesters error:', error);
        return res.status(400).json({ error: error.message });
      }
      deletedDbCount = data ? data.length : 0;
    }

    const deptMap = loadSemDeptMap();
    ids.forEach(id => {
      delete deptMap[id];
      delete deptMap[String(id)];
    });
    saveSemDeptMap(deptMap);

    notifyChange('SEMESTERS_CHANGED', { action: 'delete_bulk', ids });
    res.json({
      message: 'Semesters deleted from Supabase DB successfully',
      deletedCount: deletedDbCount + extraToDelete.length
    });
  } catch (err) {
    console.error('Server error bulk deleting semesters:', err);
    res.status(500).json({ error: 'Server error bulk deleting semesters from database' });
  }
});

module.exports = router;

