import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MasteryBadge, classifyMasteryStatus } from '../components/ui/MasteryBadge';

describe('Step 4 — Mastery classification & colorblind-safe badges', () => {
  it('classifies INSUFFICIENT_DATA, GAP, SHAKY, STRONG consistently', () => {
    expect(classifyMasteryStatus(0.95, 0.2)).toBe('INSUFFICIENT_DATA');
    expect(classifyMasteryStatus(0.45, 0.5)).toBe('GAP');
    expect(classifyMasteryStatus(0.65, 0.5)).toBe('SHAKY');
    expect(classifyMasteryStatus(0.85, 0.8)).toBe('STRONG');
  });

  it('renders readable status text alongside score percentage', () => {
    render(<MasteryBadge status="GAP" score={0.42} />);
    expect(screen.getByText('Cần củng cố')).toBeInTheDocument();
    expect(screen.getByText('(42%)')).toBeInTheDocument();
  });
});
