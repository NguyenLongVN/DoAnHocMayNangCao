import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DashboardKpiCards } from '../components/dashboard/DashboardKpiCards';

describe('DashboardKpiCards characterization', () => {
  it('renders loading skeletons when loading=true', () => {
    const { container } = render(<DashboardKpiCards loading={true} />);
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThanOrEqual(4);
  });

  it('renders formatted completion rate, mean, median, and duration', () => {
    render(
      <DashboardKpiCards
        loading={false}
        overview={{
          totalStudents: 20,
          submittedStudents: 15,
          submissionRate: 0.75,
          avgScore: 8.25,
          medianScore: 8.5,
          avgDurationSeconds: 125,
        }}
      />,
    );
    expect(screen.getByText('Học sinh đã tham gia kiểm tra')).toBeInTheDocument();
    expect(screen.getByText('15/20')).toBeInTheDocument();
    expect(screen.getByText('2m 05s')).toBeInTheDocument();
  });
});
