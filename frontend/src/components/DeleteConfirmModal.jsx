import React from 'react';
import { Trash2, CheckCircle, XCircle } from 'lucide-react';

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
  leave_approve: {
    title: 'Confirm Leave Approval',
    subtitle: '✅ Leave Status Action',
    variant: 'success',
    confirmLabel: 'Yes, Approve Leave',
    actionText: 'approve the leave request for',
    description: 'This leave application will be marked as Approved.'
  },
  leave_reject: {
    title: 'Confirm Leave Rejection',
    subtitle: '⚠️ Leave Status Action',
    variant: 'danger',
    confirmLabel: 'Yes, Reject Leave',
    actionText: 'reject the leave request for',
    description: 'This leave application will be marked as Rejected.'
  },
  student: {
    title: 'Confirm Student Deletion',
    description: 'All associated attendance history will also be permanently deleted.'
  }
};

const VARIANT_STYLES = {
  danger: {
    cardBorder: '#fca5a5',
    iconBg: '#fee2e2',
    iconBorder: '#fca5a5',
    subtitleColor: '#dc2626',
    buttonBg: 'linear-gradient(135deg, #ef4444, #dc2626)',
    buttonShadow: '0 4px 16px rgba(239, 68, 68, 0.35)',
    buttonClass: 'btn btn-danger'
  },
  success: {
    cardBorder: '#86efac',
    iconBg: '#dcfce7',
    iconBorder: '#86efac',
    subtitleColor: '#16a34a',
    buttonBg: 'linear-gradient(135deg, #22c55e, #16a34a)',
    buttonShadow: '0 4px 16px rgba(34, 197, 94, 0.35)',
    buttonClass: 'btn'
  }
};

export default function DeleteConfirmModal({
  isOpen,
  entityType = 'student',
  itemName = '',
  icon = null,
  title: customTitle = '',
  subtitle = '',
  variant = '',
  message = null,
  confirmLabel = '',
  cancelLabel = 'Cancel',
  onCancel,
  onConfirm
}) {
  if (!isOpen) return null;

  const config = ENTITY_CONFIG[entityType] || ENTITY_CONFIG.student;
  const displayTitle = customTitle || config.title;
  const displaySubtitle = subtitle || config.subtitle || '⚠️ Permanent System Action';
  const displayConfirmLabel = confirmLabel || config.confirmLabel || 'Yes, Delete Now';
  const actionText = config.actionText || 'delete';
  const resolvedVariant = variant || config.variant || 'danger';
  const theme = VARIANT_STYLES[resolvedVariant] || VARIANT_STYLES.danger;
  const defaultIcon =
    entityType === 'leave_approve' ? (
      <CheckCircle size={26} color="#16a34a" />
    ) : entityType === 'leave_reject' ? (
      <XCircle size={26} color="#ef4444" />
    ) : (
      <Trash2 size={26} color="#ef4444" />
    );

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
          border: `1.5px solid ${theme.cardBorder}`,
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
            background: theme.iconBg,
            border: `1px solid ${theme.iconBorder}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0
          }}>
            {icon || defaultIcon}
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.2rem', color: '#0f172a', fontWeight: '800' }}>
              {displayTitle}
            </h3>
            <span style={{ fontSize: '0.78rem', color: theme.subtitleColor, fontWeight: '700' }}>
              {displaySubtitle}
            </span>
          </div>
        </div>

        <p style={{ fontSize: '0.94rem', color: '#334155', margin: 0, lineHeight: 1.55 }}>
          {message || (
            <>Are you sure you want to {actionText} <strong style={{ color: '#0f172a', fontWeight: '800' }}>{itemName}</strong>? {config.description}</>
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
            className={theme.buttonClass}
            onClick={onConfirm}
            style={{
              padding: '9px 22px',
              fontSize: '0.88rem',
              fontWeight: '700',
              background: theme.buttonBg,
              color: '#ffffff',
              border: 'none',
              borderRadius: '10px',
              boxShadow: theme.buttonShadow,
              cursor: 'pointer'
            }}
          >
            {displayConfirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
