import React from 'react';
import { Trash2 } from 'lucide-react';

const ENTITY_CONFIG = {
  department: {
    title: 'Confirm Department Deletion',
    description: 'This department will be permanently deleted from the system.'
  },
  faculty: {
    title: 'Confirm Faculty Deletion',
    description: 'This faculty account will be permanently deleted from the system.'
  },
  semester: {
    title: 'Confirm Semester Deletion',
    description: 'All associated semester data will also be permanently removed.'
  },
  leave: {
    title: 'Confirm Leave Deletion',
    description: 'This leave application record will be permanently deleted from the system.'
  },
  student: {
    title: 'Confirm Student Deletion',
    description: 'All associated attendance history will also be permanently deleted.'
  }
};

export default function DeleteConfirmModal({
  isOpen,
  entityType = 'student',
  itemName = '',
  icon = null,
  title: customTitle = '',
  subtitle = '⚠️ Permanent System Action',
  message = null,
  confirmLabel = 'Yes, Delete Now',
  cancelLabel = 'Cancel',
  onCancel,
  onConfirm
}) {
  if (!isOpen) return null;

  const { title: entityTitle, description } = ENTITY_CONFIG[entityType] || ENTITY_CONFIG.student;
  const displayTitle = customTitle || entityTitle;

  return (
    <div
      onClick={onCancel}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 999999,
        background: 'transparent',
        backdropFilter: 'blur(5px)',
        WebkitBackdropFilter: 'blur(5px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        boxSizing: 'border-box'
      }}
    >
      <div
        className="custom-confirm-modal"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '440px',
          maxWidth: '100%',
          padding: '28px',
          borderRadius: '20px',
          border: '1.5px solid #fca5a5',
          background: '#ffffff',
          boxShadow: '0 25px 60px rgba(0, 0, 0, 0.25)',
          display: 'flex',
          flexDirection: 'column',
          gap: '18px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <div style={{
            width: '48px',
            height: '48px',
            borderRadius: '14px',
            background: '#fee2e2',
            border: '1px solid #fca5a5',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0
          }}>
            {icon || <Trash2 size={26} color="#ef4444" />}
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.2rem', color: '#0f172a', fontWeight: '800' }}>
              {displayTitle}
            </h3>
            <span style={{ fontSize: '0.78rem', color: '#dc2626', fontWeight: '700' }}>
              {subtitle}
            </span>
          </div>
        </div>

        <p style={{ fontSize: '0.94rem', color: '#334155', margin: 0, lineHeight: 1.55 }}>
          {message || (
            <>Are you sure you want to delete <strong style={{ color: '#0f172a', fontWeight: '800' }}>{itemName}</strong>? {description}</>
          )}
        </p>

        <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end', marginTop: '6px' }}>
          <button
            type="button"
            className="btn-cancel-modal"
            onClick={onCancel}
            style={{
              padding: '9px 20px',
              fontSize: '0.88rem',
              fontWeight: '600',
              borderRadius: '10px',
              border: '1.5px solid #cbd5e1',
              background: '#f1f5f9',
              color: '#334155',
              cursor: 'pointer',
              transition: 'all 0.15s ease'
            }}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={onConfirm}
            style={{
              padding: '9px 22px',
              fontSize: '0.88rem',
              fontWeight: '700',
              background: 'linear-gradient(135deg, #ef4444, #dc2626)',
              color: '#ffffff',
              border: 'none',
              borderRadius: '10px',
              boxShadow: '0 4px 16px rgba(239, 68, 68, 0.35)',
              cursor: 'pointer'
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
