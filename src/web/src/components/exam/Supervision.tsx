export const supervisionOptions = [
  ['requireFullscreen', 'Yêu cầu toàn màn hình', 'Thoát toàn màn hình trên thiết bị hỗ trợ tính 1 điểm vi phạm.'],
  ['trackFocusLoss', 'Ghi nhận rời màn hình', 'Chuyển tab hoặc rời cửa sổ từ 3 giây tính 1 điểm mỗi lần.'],
  ['blockClipboard', 'Hạn chế sao chép và dán', 'Chặn sao chép, cắt, dán và menu chuột phải trong bài làm.'],
  ['preventScreenshot', 'Chống chụp màn hình & gắn watermark truy vết', 'Hiển thị watermark thông tin học sinh, che mờ nội dung khi rời cửa sổ và chặn phím PrintScreen / in PDF.'],
  ['detectDevTools', 'Ghi nhận dấu hiệu mở công cụ phát triển', 'Ghi nhận phím tắt và dấu hiệu bất thường để giáo viên xem xét.'],
  ['trackResizeAnomaly', 'Ghi nhận thay đổi kích thước bất thường', 'Ghi nhận khi diện tích cửa sổ giảm hơn 15% để giáo viên xem xét.'],
] as const;

export type Supervision = Record<typeof supervisionOptions[number][0], boolean>;
export const defaults: Supervision = {
  requireFullscreen: false, trackFocusLoss: false, blockClipboard: false,
  preventScreenshot: false, detectDevTools: false, trackResizeAnomaly: false,
};

export function hasSupervision(policy: Supervision) {
  return supervisionOptions.some(([key]) => policy[key]);
}

export function canRequestFullscreen() {
  return Boolean(document.fullscreenEnabled && document.documentElement.requestFullscreen);
}

export function ExamRules({ policy }: { policy: Supervision & {
  maxViolations: number; autoSubmitOnLimit: boolean; version?: number;
} }) {
  const unsupported = policy.requireFullscreen && !canRequestFullscreen();
  return <>
    {hasSupervision(policy) && <ul className="list-disc space-y-1 pl-5">
      {supervisionOptions.map(([key, label, hint]) => policy[key] && <li key={key}>
        <strong>{label}.</strong> {hint}
      </li>)}
    </ul>}
    {(policy.trackFocusLoss || policy.requireFullscreen || policy.preventScreenshot || policy.version === 1) && (
      <p>Giới hạn {policy.maxViolations} điểm vi phạm. {policy.autoSubmitOnLimit
        ? 'Tự nộp khi chạm ngưỡng.' : 'Ghi nhận để giáo viên xem xét.'}</p>
    )}
    {unsupported && <p role="status" className="rounded-lg bg-amber-50 p-3 text-amber-900">
      Thiết bị không hỗ trợ toàn màn hình. Bạn vẫn có thể làm và nộp bài bình thường.
      Không tính vi phạm toàn màn hình. Các quy định khác vẫn áp dụng.
    </p>}
  </>;
}
