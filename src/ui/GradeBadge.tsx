import { GRADE_WORDS } from '../core/grade';
import type { Grade } from '../core/types';

// Color is always paired with a shape and words (spec 11 accessibility).
export function GradeBadge({ grade }: { grade: Grade }) {
  return (
    <span className={`grade g${grade}`}>
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
        {grade === 2 && <path d="M4 10.5l4 4 8-9" stroke="currentColor" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />}
        {grade === 1 && <path d="M4 10h12" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />}
        {grade === 0 && (
          <path d="M15 6.5A6 6 0 1 0 16 11M15 2.5v4h-4" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        )}
      </svg>
      {GRADE_WORDS[grade]}
    </span>
  );
}
