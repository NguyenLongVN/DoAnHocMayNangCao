# Phase 5 Offline Experiment Space (`experiments/phase5`)

Không gian nghiên cứu và thực nghiệm ngoại tuyến (offline-only) cho **Phase 5: BKT Parameter Optimization, Label Sensitivity & Synthetic Forget Benchmark**.

## Nguyên tắc cách ly Production (BẮT BUỘC)

- **Tuyệt đối không** sửa code production trong `src/ai-service/`, `src/api/`, `src/web/`.
- **Tuyệt đối không** thay đổi các tham số BKT baseline production trong `src/ai-service/app/config.py` (`P(L0)=0.25, P(T)=0.15, P(G)=0.25, P(S)=0.10, P(F)=0.03`).
- **Tuyệt đối không** ghi dữ liệu vào PostgreSQL hoặc Redis production.
- **Tuyệt đối không** sửa, đổi tên, di chuyển hoặc sao chép tệp dữ liệu lớn từ `datasets/phase5/` vào thư mục này.

## Cấu trúc dự kiến (triển khai theo từng Checkpoint được phê duyệt)

```text
experiments/phase5/
├── README.md
├── config/            # Cấu hình YAML cho từng experiment & seed
├── data/README.md     # Tham chiếu đường dẫn dữ liệu gốc (không lưu bản sao lớn)
├── src/               # Mã nguồn nghiên cứu BKT, EM, Synthetic Generator, Junyi Analysis
├── tests/             # Unit tests độc lập cho logic thí nghiệm
├── outputs/           # Kết quả metrics JSON/CSV và artifacts không chứa PII
└── reports/           # Báo cáo từng checkpoint & báo cáo tổng hợp cuối
```
