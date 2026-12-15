# PHASE 5 – CHECKPOINT 1.0 REPORT
## Repository & Experiment Safety Audit

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 5 – Offline BKT Optimization & Forget Validation  
**Checkpoint:** 1.0 – Repository & Experiment Safety Audit  
**Ngày thực hiện:** 2026-12-09  
**Verdict:** **`PASS`** (Chờ phê duyệt trước khi chuyển sang Checkpoint 1.1)

---

## 1. Mục tiêu

Xác minh đầy đủ cấu trúc repository, ranh giới mã nguồn BKT/Forget production, trạng thái Git safety, bộ dữ liệu thực tế, môi trường Python/dependencies và baseline test suite hiện có để bảo đảm môi trường đủ điều kiện chạy các thí nghiệm Phase 5 một cách **hoàn toàn cô lập (offline-only)** mà không làm ảnh hưởng đến production Phase 1–4.

---

## 2. Công việc đã thực hiện

1. Kiểm tra cấu trúc thư mục toàn repository (`E:\nam4\DA-hocmay`) và xác định chính xác vị trí mã nguồn AI Service, Backend, Frontend, Datasets và Reports.
2. Kiểm tra trạng thái Git bằng lệnh `git status`.
3. Đọc và đối chiếu trực tiếp code BKT & Forget production trong `src/ai-service`:
   - `src/ai-service/app/config.py`
   - `src/ai-service/app/scoring/schemas.py`
   - `src/ai-service/app/scoring/bkt_engine.py`
   - `src/ai-service/app/scoring/replay.py`
   - `src/ai-service/app/scoring/normalizer.py`
4. Xác định bộ kiểm thử hiện có tại `src/ai-service/tests/` và chạy baseline `pytest -v`.
5. Kiểm tra tồn tại các tệp dataset `datasets/phase5/assistments/` và `datasets/phase5/junyi/`.
6. Kiểm tra phiên bản Python và các thư viện khoa học dữ liệu hiện có trong môi trường (không cài đặt thêm, không nâng cấp).
7. Khởi tạo không gian thí nghiệm cô lập `experiments/phase5/` (chỉ tạo README, mô tả data và báo cáo Checkpoint 1.0; chưa viết/chạy code xử lý hay train mô hình).

---

## 3. Danh sách file tạo/sửa

### File tạo mới
- `experiments/phase5/README.md`
- `experiments/phase5/data/README.md`
- `experiments/phase5/reports/PHASE5_CHECKPOINT1_0_AUDIT.md`

### File sửa đổi
- **Không sửa bất kỳ file nào** trong `src/`, `datasets/`, `docker-compose.yml`, `.env`, hoặc các báo cáo Phase 1–4.

---

## 4. Lệnh đã chạy

1. Kiểm tra cấu trúc thư mục, Git và thư viện Python:
   ```powershell
   Set-Location E:\nam4\DA-hocmay
   Get-ChildItem -Depth 1 | Select-Object Name, Mode
   git status 2>&1
   C:\Users\129lo\AppData\Local\Programs\Python\Python310\python.exe -c "..."
   ```
2. Chạy baseline test suite `src/ai-service`:
   ```powershell
   Set-Location E:\nam4\DA-hocmay\src\ai-service
   pytest -v -m "not skip"
   ```

---

## 5. Kết quả thực tế

### 5.1. Cấu trúc Repository & Ranh giới Production
- `src/ai-service/`: Dịch vụ FastAPI + Celery Python (Phase 1–4 production).
- `src/api/`: Backend ASP.NET Core (NGOÀI PHẠM VI — KHÔNG CHẠM).
- `src/web/`: Frontend React/TypeScript (NGOÀI PHẠM VI — KHÔNG CHẠM).
- `datasets/phase5/`: Dữ liệu gốc (READ-ONLY — KHÔNG CHẠM).
- `reports/phase5/`: Báo cáo & kết quả audit Checkpoint 0 (`PHASE_5_DATASET_AUDIT.md`, `audit_results.json`, `audit_datasets.py`).
- `experiments/phase5/`: Vùng thí nghiệm Phase 5 cô lập mới khởi tạo.

### 5.2. Mã nguồn BKT & Forget Production (Bất biến)
- **Tham số baseline (`src/ai-service/app/config.py`, lines 30–40 & `bkt_engine.py`, `BktParams`):**
  - `BKT_P_L0 = 0.25`
  - `BKT_P_T = 0.15`
  - `BKT_P_G = 0.25`
  - `BKT_P_S = 0.10`
  - `BKT_P_F = 0.03`
  - `BKT_CORRECT_THRESHOLD = 0.70`
  - Ràng buộc cứng: `0 <= p <= 1` và `p_g + p_s < 1.0`.
- **Trình tự cập nhật chuẩn trong `step_bkt` (`bkt_engine.py`, lines 159–184 & `replay.py`, lines 65–135):**
  1. **Forget (`apply_forget`):** Giữ nguyên nếu `is_first_observation` hoặc `delta_days == 0.0`; ngược lại `P(L_after_gap) = P(L_previous) * (1 - P(F)) ^ delta_days`.
  2. **Bayesian posterior (`bayesian_update`):**
     - `correct == 1`: `prior * (1 - S) / [prior * (1 - S) + (1 - prior) * G]`
     - `correct == 0`: `prior * S / [prior * S + (1 - prior) * (1 - G)]`
  3. **Learning transition (`apply_learning_transition`):** `P(L_next) = P(L | obs) + (1 - P(L | obs)) * P(T)`.
- **Quyết định kỹ thuật cách ly:** Các thí nghiệm trong `experiments/phase5/src/` sẽ triển khai module BKT/EM riêng (tương thích toán học 100% với `bkt_engine.py` và kiểm chứng bằng unit test đối chiếu công thức mà không chỉnh sửa `src/ai-service/`).

### 5.3. Kiểm tra Git Safety
- Lệnh `git status` trả về: `fatal: not a git repository (or any of the parent directories): .git`.
- Thư mục gốc hiện **không được khởi tạo là Git repository**. Do đó việc bảo vệ dữ liệu gốc và code production được thực thi nghiêm ngặt qua cơ chế cô lập thư mục (`experiments/phase5/`), không ghi đè tệp hiện có và kiểm tra dấu thời gian `LastWriteTime`.

### 5.4. Kiểm tra Datasets & Môi trường Python
- **Datasets đã xác nhận tồn tại:**
  - `datasets/phase5/assistments/2015_100_skill_builders_main_problems.csv` (`18,334,729` bytes, `708,631` dòng).
  - `datasets/phase5/junyi/learning_activity_2019.parquet` .. `learning_activity_2024.parquet` (6 tệp, `4,569,207,435` bytes, `1,187,428,574` dòng).
- **Môi trường Python hiện có (`C:\Users\129lo\AppData\Local\Programs\Python\Python310\python.exe`):**
  - `Python`: `3.10.11` (64-bit)
  - `numpy`: `2.2.6`
  - `pandas`: `2.3.3`
  - `pyarrow`: `25.0.1`
  - `scipy`: `1.15.3`
  - `sklearn` (`scikit-learn`): `1.7.2`
  - `yaml` (`PyYAML`): `6.0.3`
  - `pytest`: `9.2.0`
  - `matplotlib`: `3.10.8`
- **Kết luận môi trường:** Tất cả thư viện cần thiết cho xử lý Parquet/CSV, EM, tối ưu hóa số, metrics (`sklearn.metrics`), group splitting và unit testing đã cài sẵn — **không cần chỉnh sửa môi trường Python**.

### 5.5. Kế hoạch cấu trúc thư mục Experiment đề xuất cho các Checkpoint tiếp theo
```text
experiments/phase5/
├── README.md
├── config/
│   ├── assistments.yaml
│   └── synthetic_forget.yaml
├── data/
│   └── README.md
├── src/
│   ├── data_loader.py
│   ├── preprocessing.py
│   ├── split.py
│   ├── bkt.py
│   ├── em.py
│   ├── synthetic_generator.py
│   ├── forget_experiment.py
│   ├── junyi_analysis.py
│   └── metrics.py
├── tests/
├── outputs/
│   ├── assistments/
│   ├── synthetic/
│   └── junyi/
└── reports/
    ├── PHASE5_CHECKPOINT1_0_AUDIT.md
    └── ... (báo cáo từng checkpoint & PHASE5_CHECKPOINT1_REPORT.md)
```

---

## 6. Test Results (Baseline Production Suite trước Experiment)

Lệnh: `Set-Location E:\nam4\DA-hocmay\src\ai-service; pytest -v -m "not skip"`
- **Tổng số test thu thập:** `76` items
- **Passed:** **`75`** (bao gồm toàn bộ `37/37` tests Phase 1–2 BKT/Scoring/Replay/PG Audit, `15/15` tests Phase 3 DAG/Gemini/Celery/Docker E2E, và `23` tests Phase 4 Material Tagging)
- **Skipped:** **`1`** (`test_live_gemini_material_auto_tagging_optional` do không có `GEMINI_API_KEY`)
- **Failed:** **`0`** (`1` warning `PytestDeprecationWarning` từ `starlette.testclient`, chạy hết `12.20s`)

---

## 7. Acceptance Checklist (Checkpoint 1.0)

- [x] Đã xác định code production (`src/ai-service/app/scoring/bkt_engine.py`, `replay.py`, `config.py`) và ranh giới bảo vệ.
- [x] Đã xác định đúng đường dẫn dataset (`datasets/phase5/assistments/*.csv`, `datasets/phase5/junyi/*.parquet`).
- [x] Đã xác định môi trường thực thi (`Python 3.10.11` và đủ `numpy`, `pandas`, `pyarrow`, `scipy`, `sklearn`, `yaml`, `pytest`).
- [x] Không có thay đổi production.
- [x] Không có thay đổi dữ liệu gốc.
- [x] Đã kiểm tra baseline test suite (`75 passed, 1 skipped, 0 failed`).
- [x] Có kế hoạch experiment độc lập tại `experiments/phase5/`.
- [x] Có báo cáo Checkpoint 1.0 (`experiments/phase5/reports/PHASE5_CHECKPOINT1_0_AUDIT.md`).

---

## 8. Issues và Limitations

1. **Workspace không phải Git repository:** `git status` báo `fatal: not a git repository`. Rủi ro mất dấu thay đổi ngoài ý muốn được kiểm soát bằng cách cách ly hoàn toàn mọi mã nguồn/cấu hình mới vào `experiments/phase5/` và không sửa các thư mục sẵn có (`src/`, `datasets/`).
2. **Dữ liệu ASSISTments và Junyi giữ nguyên các giới hạn từ Checkpoint 0:** ASSISTments thiếu timestamp (sẽ cố định `P(F) = 0.0` ở Checkpoint 1.2) và có `3.50%` fractional `correct`; Junyi thiếu nhãn `correct` và `Info_Content` (chỉ phân tích hành vi/thời gian ở Checkpoint 1.4).

---

## 9. Verdict

**`PASS`** — Môi trường, cấu trúc cô lập `experiments/phase5/`, baseline tests (`75/75` khả dụng PASS) và ranh giới bảo vệ production hoàn toàn sẵn sàng để triển khai thí nghiệm ngoại tuyến.

---

## 10. Đề xuất Checkpoint tiếp theo

- **Đề xuất chuyển sang Checkpoint 1.1 — ASSISTments Preprocessing & Student-Grouped Split:**
  - Xác thực lại tệp `2015_100_skill_builders_main_problems.csv`.
  - Tạo pipeline tiền xử lý cho **Experiment A** (`raw_score >= 0.70 -> 1`, giữ fractional) và **Experiment B** (`1.0`/`0.0` thuần, loại bỏ fractional, báo cáo chính xác số dòng/học sinh bị loại).
  - Áp dụng **chia tập theo `student_id`** (`70% Train / 15% Validation / 15% Test`, dùng cùng seed và tập học sinh chung hợp lệ cho cả A và B để so sánh công bằng, zero student leakage) cùng unit tests đầy đủ.
- **Đang dừng hoàn toàn tại Checkpoint 1.0 — chờ phê duyệt của bạn để bắt đầu Checkpoint 1.1.**
