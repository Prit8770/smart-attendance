import React from 'react';
import { GraduationCap } from 'lucide-react';

/**
 * Full-screen EduMark animated loader shown during portal bootstrap and lazy dashboard transitions.
 */
export default function PageLoader({ message = 'Attendance Management System' }) {
  return (
    <div className="edumark-react-loader" role="status" aria-live="polite">
      <div className="edumark-splash-glow-1" />
      <div className="edumark-splash-glow-2" />
      <div className="edumark-loader-orbit">
        <div className="edumark-ring-outer" />
        <div className="edumark-ring-inner" />
        <div className="edumark-badge-core">
          <GraduationCap size={28} color="#0f172a" strokeWidth={2.3} />
        </div>
      </div>
      <div className="edumark-loader-brand">
        Edu<span>Mark</span>
      </div>
      <div className="edumark-loader-sub">{message}</div>
      <div className="edumark-loader-track">
        <div className="edumark-loader-bar" />
      </div>
    </div>
  );
}
