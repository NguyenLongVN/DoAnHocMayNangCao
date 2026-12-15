# PHASE 5 – CHECKPOINT 1.2 / STAGE 1 REPORT
## Pre-Implementation Audit (`Stage 1 — Audit`)

**Dự án:** Smart Classroom / AI Education Platform  
**Checkpoint:** 1.2 – Stage 1 (Audit Only)  
**Ngày thực hiện:** 2026-12-09  
**Verdict Stage 1:** **`PASS`** (Chờ phê duyệt trước khi chuyển sang Stage 2 – Sequence Builder)

---

## 1. Mục tiêu Stage 1

Xác minh toàn bộ output Checkpoint 1.1, dữ liệu gốc ASSISTments 2015, mã nguồn BKT production (read-only) và trạng thái Git safety trước khi triển khai `student_interaction_index`, BKT 4 tham số và EM hỗ trợ missing emission. Không triển khai EM trong Stage 1.

---

## 2. Xác minh Git Safety

- **Branch & Commit:** `* main d6639d3 [origin/main] Initial commit` (`https://github.com/NguyenLongVN/DoAnHocMayNangCao.git`)
- **Trạng thái `git status -s`:** Không có tệp production hay tệp Checkpoint 1.1 nào bị chỉnh sửa hoặc xóa; toàn bộ thay đổi mới chỉ nằm trong phạm vi `experiments/phase5/`.
- **Ràng buộc:** Giữ nguyên toàn bộ file production (`src/ai-service/`, `src/api/`, `src/web/`), dữ liệu gốc (`datasets/`), và kết quả Checkpoint 1.1 (`experiments/phase5/outputs/assistments/`).

---

## 3. Kiểm tra Production Code (Read-Only)

Đã kiểm tra các đường dẫn thực tế hiện có trong `src/ai-service/app/`:
- `src/ai-service/app/config.py`: Tham số BKT baseline (`0.25, 0.15, 0.25, 0.10, 0.03`), `bkt_correct_threshold = 0.70`.
- `src/ai-service/app/scoring/schemas.py`: `RawAnswerRecord`, `BktObservation`, `ALLOWED_CORRECT_THRESHOLDS = (0.50, 0.70, 0.80)`.
- `src/ai-service/app/scoring/bkt_engine.py`: Thứ tự `step_bkt` = `apply_forget` → `bayesian_update` → `apply_learning_transition`. Khi cố định `P(F) = 0.0` cho Checkpoint 1.2, bước cập nhật là `bayesian_update` → `apply_learning_transition`.
- `src/ai-service/app/scoring/replay.py`: `replay_topic_bkt` chạy Full Replay độc lập từng `(student_id, topic_id)`.
- `src/ai-service/app/scoring/normalizer.py`: `normalize_observations`.

*(Không có file production nào bị sửa đổi.)*

---

## 4. Kiểm tra Output Checkpoint 1.1 & Dữ liệu gốc

| Thành phần kiểm tra | Kết quả đo thực tế | Trạng thái |
|---|---|---|
| Raw CSV (`datasets/phase5/assistments/2015_100_skill_builders_main_problems.csv`) | `708,631` rows, `19,917` students, `100` `sequence_id` | Hợp lệ |
| `A_full` (`experiments/phase5/outputs/assistments/A_full/assistments_a_full.parquet`) | `708,631` rows | Khớp 100% |
| `B_full` (`experiments/phase5/outputs/assistments/B_full/assistments_b_full.parquet`) | `683,801` rows (đã lọc bỏ `24,830` fractional) | Khớp Checkpoint 1.1 |
| `split_students.json` | Train `13,545` / Val `2,902` / Test `2,903` (tổng `19,350`, overlap = `0 / 0 / 0`) | Hợp lệ, zero leakage |
| `A_common` (`train` / `val` / `test`) | `501,392` + `103,724` + `102,838` = `707,954` rows (khớp 100% số dòng raw của `19,350` học sinh; chứa `24,643` dòng fractional; `124,359` chuỗi `(student_id, skill_id)`, trong đó `13,761` chuỗi chứa `>= 1` fractional) | Đầy đủ timeline gốc |
| `B_common` (`train` / `val` / `test`) | `484,083` + `100,134` + `99,094` = `683,311` rows (**đã xóa mất `24,643` dòng fractional**) | Chỉ dùng đối chiếu số lượng |
| Đan xen kỹ năng trong timeline (`interleaved skill switches`) | `7,857 / 19,917` học sinh (`39.4%`) chuyển đổi qua lại giữa các `sequence_id` trên timeline gốc | Cần lưu `student_interaction_index` toàn cục trước khi tách chuỗi `(student_id, skill_id)` |

---

## 5. Phát hiện phương pháp luận quan trọng cho Stage 2

1. **`B_common` của Checkpoint 1.1 đã xóa các dòng fractional (`683,311` vs `707,954` dòng):**
   - Để tuân thủ đúng yêu cầu Section I & IV của Checkpoint 1.2 (giữ nguyên vị trí fractional interaction trong chuỗi học tập như **unlabeled observations** mà không sửa tệp Checkpoint 1.1), **Stage 2 (`Sequence Builder`) sẽ tái dựng `student_interaction_index` (`1..N`) trực tiếp từ dữ liệu gốc `2015_100_skill_builders_main_problems.csv`** trước mọi thao tác lọc, rồi áp dụng đúng danh sách `19,350` học sinh và chia split từ `split_students.json` của Checkpoint 1.1.
   - Nhờ vậy:
     - **Timeline A** và **Timeline B** cùng chứa chính xác **`707,954` interactions** của `19,350` học sinh với cùng `student_interaction_index`.
     - **Timeline A:** Toàn bộ `707,954` dòng có `label_observed = True` (`correct = 1 if raw_score >= 0.70 else 0`).
     - **Timeline B:** `683,311` dòng binary có `label_observed = True` (`correct` là `0`/`1`) và **`24,643` dòng fractional** giữ nguyên vị trí với `label_observed = False`, `correct = None`, `is_fractional = True`.
2. **Bảo toàn tệp Checkpoint 1.1:** Các tệp đầu ra Checkpoint 1.2 sẽ được ghi vào vùng riêng (ví dụ `experiments/phase5/data/checkpoint_1_2/` hoặc `outputs/checkpoint_1_2/`) để không ghi đè Checkpoint 1.1.

---

## 6. Acceptance Checklist (Stage 1 — Audit)

- [x] Đã kiểm tra output Checkpoint 1.1 (`split_students.json`, `A_common`, `B_common`, `A_full`, `B_full`).
- [x] Đã kiểm tra production code ở chế độ read-only.
- [x] Đã kiểm tra Git safety (`git status`, `branch`, `HEAD`).
- [x] Chưa triển khai EM và chưa chỉnh sửa code/dữ liệu ngoài `experiments/phase5/`.

---

## 7. Kết luận & Đề xuất Stage 2

- **Verdict Stage 1:** **`PASS`** — Đã hoàn tất kiểm toán điều kiện tiên quyết và phát hiện rõ cách tái dựng timeline A/B bảo toàn fractional từ dữ liệu gốc + `split_students.json`.
- **Dừng hoàn toàn tại Stage 1 — Chờ phê duyệt của bạn để chuyển sang `Stage 2 — Sequence Builder` (`student_interaction_index`, Timeline A/B và unit tests).**
