import { useId } from 'react';

export function subjectKind(code = '') {
  if (/^(MATH|TOAN)/i.test(code)) return 'math';
  if (/^(CS|TIN|CNTT)/i.test(code)) return 'cs';
  return 'other';
}

/** Small diagrams on the cover of each subject notebook. */
export function SubjectMark({ code }: { code?: string }) {
  const grid = useId();
  const kind = subjectKind(code);
  return (
    <svg aria-hidden="true" viewBox="0 0 156 96" className="subject-mark" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <defs><pattern id={grid} width="12" height="12" patternUnits="userSpaceOnUse">
        <path strokeWidth="1" opacity=".2" d="M0 12V0H12" />
      </pattern></defs>
      <rect width="156" height="96" fill={`url(#${grid})`} stroke="none" />
      {kind === 'math' ? <>
        <path strokeWidth="1.4" d="M12 60H144l-5-4m5 4-5 4M60 90V6l-4 5m4-5 4 5"/>
        <path strokeWidth="2.6" d="M24 12Q78 156 132 12"/>
        <path d="M16 76L136 16" strokeDasharray="4 5"/>
        <circle cx="60" cy="54" r="3.5" fill="currentColor" />
      </> : kind === 'cs' ? <>
        <rect x="53" y="23" width="50" height="50" rx="6"/>
        <path d="M42 36H18m35 12H12m41 12H36L24 72M103 36h17l12-12m-29 24h38m-38 12h15l12 12M66 23V12m12 11V6m12 17V12M66 73v11m12-11v17m12-17v11M53 36H42"/>
        <path strokeWidth="2.6" d="m69 41-7 7 7 7m18-14 7 7-7 7M81 38l-6 20"/>
        {[[15,36],[9,48],[22,74],[134,22],[144,48],[132,74]].map(([x,y]) => <circle key={x} cx={x} cy={y} r="3"/>)}
      </> : <path d="M78 30Q54 15 30 21v48q24-6 48 9 24-15 48-9V21Q102 15 78 30v48M42 36l23 4m-23 9 23 4m26-13 23-4M91 53l23-4"/>}
    </svg>
  );
}
