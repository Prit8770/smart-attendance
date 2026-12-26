const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const { supabase } = require('../db');
const { authenticateJWT } = require('./auth');
const { notifyChange } = require('../syncEmitter');

const rulesFilePath = path.join(__dirname, '../data/defaulter_rules.json');
const activeRuleFilePath = path.join(__dirname, '../data/active_defaulter_rule.json');
const dataDir = path.join(__dirname, '../data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

function cleanLegacyRules(parsed) {
  if (!Array.isArray(parsed)) return [];
  // Filter out legacy hardcoded dummy rules
  return parsed.filter(
    r => !(r.id === 1 && r.name === 'Engineering Theory Cutoff') && !(r.id === 2 && r.name === 'Critical Defaulter Threshold')
  );
}

function getLocalRules() {
  if (fs.existsSync(rulesFilePath)) {
    try {
      const content = fs.readFileSync(rulesFilePath, 'utf8');
      return cleanLegacyRules(JSON.parse(content));
    } catch (e) {
      console.error('Error reading defaulter_rules.json:', e);
      return [];
    }
  }
  return [];
}

function saveLocalRules(rules) {
  try {
    fs.writeFileSync(rulesFilePath, JSON.stringify(rules, null, 2), 'utf8');
  } catch (e) {
    console.error('Error writing defaulter_rules.json:', e);
  }
}

function getLocalActiveRuleId() {
  if (fs.existsSync(activeRuleFilePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(activeRuleFilePath, 'utf8'));
      return parsed && parsed.activeRuleId !== undefined ? parsed.activeRuleId : null;
    } catch (e) {
      console.error('Error reading active_defaulter_rule.json:', e);
      return null;
    }
  }
  return null;
}

function saveLocalActiveRuleId(activeRuleId) {
  try {
    fs.writeFileSync(activeRuleFilePath, JSON.stringify({ activeRuleId: activeRuleId ?? null }, null, 2), 'utf8');
  } catch (e) {
    console.error('Error writing active_defaulter_rule.json:', e);
  }
}

async function loadAllRules() {
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'defaulter_rules')
      .maybeSingle();
    if (!error && data && data.value) {
      return cleanLegacyRules(JSON.parse(data.value));
    }
  } catch (e) {}
  return getLocalRules();
}

async function loadActiveRuleId() {
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'active_defaulter_rule_id')
      .maybeSingle();
    if (!error && data && data.value !== undefined && data.value !== null) {
      return JSON.parse(data.value);
    }
  } catch (e) {}
  return getLocalActiveRuleId();
}

async function persistActiveRuleId(activeRuleId) {
  const normalized = activeRuleId ?? null;
  try {
    await supabase.from('settings').upsert({
      key: 'active_defaulter_rule_id',
      value: JSON.stringify(normalized)
    });
  } catch (dbErr) {
    console.warn('Supabase active rule save fallback:', dbErr.message);
  }
  saveLocalActiveRuleId(normalized);
  return normalized;
}

// GET /api/rules - Fetch all active rules (Authenticated users)
router.get('/', authenticateJWT, async (req, res) => {
  try {
    const rules = await loadAllRules();
    return res.json(rules);
  } catch (err) {
    console.error('Error fetching rules:', err);
    return res.status(500).json({ error: 'Failed to fetch rules.' });
  }
});

// GET /api/rules/active - Fetch currently applied rule ID (Authenticated users)
router.get('/active', authenticateJWT, async (req, res) => {
  try {
    const [rules, activeRuleId] = await Promise.all([loadAllRules(), loadActiveRuleId()]);
    if (activeRuleId === null || activeRuleId === undefined || activeRuleId === '') {
      return res.json({ activeRuleId: null });
    }
    const matched = rules.find(r => String(r.id) === String(activeRuleId));
    return res.json({ activeRuleId: matched ? matched.id : null });
  } catch (err) {
    console.error('Error fetching active rule:', err);
    return res.status(500).json({ error: 'Failed to fetch active rule.' });
  }
});

// POST /api/rules/active - Set or clear the single applied rule (Admin only)
router.post('/active', authenticateJWT, async (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required.' });
  }

  const { ruleId } = req.body || {};
  try {
    if (ruleId === null || ruleId === undefined || ruleId === '') {
      await persistActiveRuleId(null);
      notifyChange('DATA_CHANGED', { entity: 'rules', action: 'active', activeRuleId: null });
      return res.json({
        success: true,
        message: 'Active rule cleared.',
        activeRuleId: null
      });
    }

    const rules = await loadAllRules();
    const matched = rules.find(r => String(r.id) === String(ruleId));
    if (!matched) {
      return res.status(404).json({ error: 'Selected rule not found.' });
    }

    await persistActiveRuleId(matched.id);
    notifyChange('DATA_CHANGED', { entity: 'rules', action: 'active', activeRuleId: matched.id });

    return res.json({
      success: true,
      message: 'Active rule applied successfully.',
      activeRuleId: matched.id,
      rule: matched
    });
  } catch (err) {
    console.error('Error setting active rule:', err);
    return res.status(500).json({ error: 'Failed to set active rule.' });
  }
});

// POST /api/rules - Save/update all rules (Admin only)
router.post('/', authenticateJWT, async (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required.' });
  }

  const { rules } = req.body;
  if (!Array.isArray(rules)) {
    return res.status(400).json({ error: 'Rules must be an array.' });
  }

  try {
    const cleanRules = cleanLegacyRules(rules);

    // Save to Supabase settings if possible
    try {
      await supabase.from('settings').upsert({
        key: 'defaulter_rules',
        value: JSON.stringify(cleanRules)
      });
    } catch (dbErr) {
      console.warn('Supabase rules save fallback:', dbErr.message);
    }

    // Save to local JSON
    saveLocalRules(cleanRules);

    const currentActiveId = await loadActiveRuleId();
    if (
      currentActiveId !== null &&
      currentActiveId !== undefined &&
      !cleanRules.some(r => String(r.id) === String(currentActiveId))
    ) {
      await persistActiveRuleId(null);
    }

    notifyChange('DATA_CHANGED', { entity: 'rules', count: cleanRules.length });

    return res.json({
      success: true,
      message: 'Rules saved successfully.',
      rules: cleanRules
    });
  } catch (err) {
    console.error('Error saving rules:', err);
    return res.status(500).json({ error: 'Failed to save rules.' });
  }
});

// DELETE /api/rules/:id - Delete a specific rule (Admin only)
router.delete('/:id', authenticateJWT, async (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required.' });
  }

  const targetId = req.params.id;
  try {
    const currentRules = await loadAllRules();
    const updated = currentRules.filter(r => String(r.id) !== String(targetId));

    try {
      await supabase.from('settings').upsert({
        key: 'defaulter_rules',
        value: JSON.stringify(updated)
      });
    } catch (e) {}

    saveLocalRules(updated);

    const currentActiveId = await loadActiveRuleId();
    if (currentActiveId !== null && currentActiveId !== undefined && String(currentActiveId) === String(targetId)) {
      await persistActiveRuleId(null);
    }

    notifyChange('DATA_CHANGED', { entity: 'rules', action: 'delete', targetId });

    return res.json({
      success: true,
      message: 'Rule deleted successfully.',
      rules: updated
    });
  } catch (err) {
    console.error('Error deleting rule:', err);
    return res.status(500).json({ error: 'Failed to delete rule.' });
  }
});

module.exports = router;
