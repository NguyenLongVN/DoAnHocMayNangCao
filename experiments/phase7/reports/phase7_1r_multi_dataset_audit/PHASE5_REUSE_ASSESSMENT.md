# ĐÁNH GIÁ KHẢ NĂNG TÁI SỬ DỤNG KẾT QUẢ PHASE 5 (`PHASE5_REUSE_ASSESSMENT`)

**Phạm vi:** Rà soát toàn bộ `experiments/phase5/` (Checkpoint 1.0 → Stage 5) để tái sử dụng trực tiếp trong Phase 7, tránh làm lại công việc đã nghiệm thu.

---

## 1. Danh mục thành phần Phase 5 được giữ lại & tái sử dụng nguyên trạng

| Thành phần | Vị trí thực tế | Kết quả đã nghiệm thu | Cách tái sử dụng cho Phase 7 |
|---|---|---|---|
| **Tiền xử lý & Split ASSISTments (`70/15/15`, seed `42`)** | `experiments/phase5/outputs/assistments/split_metadata/split_students.json`, `experiments/phase5/sequence_builder/` | `19,350` HS chung (`13,545 / 2,902 / 2,903`), zero student leakage, `14/14` tests PASS | Dùng nguyên trạng để đánh giá/đối chiếu, không chia lại split |
| **Timeline A & Timeline B Parquet (`707,954` dòng)** | `experiments/phase5/outputs/checkpoint_1_2/timeline_{a,b}/` | Đồng bộ 1-1, khôi phục đủ `24,643` fractional không nhãn | Đầu vào chuẩn cho mọi thí nghiệm đối chiếu BKT 4 tham số |
| **Mô-đun EM 4 & 5 tham số (`batched_em.py`, `forget_em.py`, `evaluation.py`)** | `experiments/phase5/bkt/` | Khớp production `< 1e-12`, đơn điệu LL `0` vi phạm, `49/49` tests PASS | Tái sử dụng trực tiếp làm engine nghiên cứu Phase 7 |
| **Kết quả Experiment B1 (`Timeline B + learn`)** | `experiments/phase5/outputs/checkpoint_1_2/stage_4/training/experiment_b1/selected_parameters.json` | `P(L0)=0.6821, P(T)=0.1489, P(G)=0.3843, P(S)=0.1330`; Test `NLL=0.547662`, `AUC=0.662612`, `ECE=0.007369` | **Giữ nguyên làm Research Baseline cho BKT 4 tham số trên ASSISTments** (không chạy lại Stage 4) |
| **Synthetic Forget Benchmark (11 kịch bản + Ablation `F0..F3`)** | `experiments/phase5/bkt/synthetic_forget.py`, `outputs/stage_5/` | Khôi phục `P(F)` sát gốc (`S9 err=0.00007`), chứng minh vai trò gap & hậu quả `F0`/`F3b` | Tái sử dụng làm chuẩn kiểm định thuật toán Forget & ablation |

---

## 2. Những gì KHÔNG được tái sử dụng trực tiếp để thay Production

1. **Tham số B1 trên ASSISTments (`L0=0.682, G=0.384`):** Chỉ tối ưu cho bài tập Skill Builders ở Mỹ, không chứng minh phù hợp với học sinh Smart Classroom Việt Nam.
2. **Giá trị `P(F) = 0.03` trên Synthetic:** Chỉ xác minh thuật toán EM 5 tham số khôi phục đúng tham số sinh, **không chứng minh** tốc độ quên thực tế của học sinh thật.

---

## 3. Những thử nghiệm thực sự còn thiếu

1. **Nghiên cứu và hiệu chỉnh `P(F)` (và BKT 5 tham số) trên dữ liệu học tập thật có ĐỒNG THỜI `(student_id, skill_id, correct, timestamp)`** (hiện cả ASSISTments 2015, Junyi hiện có, và PostgreSQL nội bộ đều chưa đáp ứng đủ đồng thời 4 điều kiện này).
2. **Đánh giá miền mục tiêu Smart Classroom:** Chỉ thực hiện được khi có nhật ký làm bài thực tế đủ dài/đa ngày hoặc quyết định có kiểm soát từ người dùng về chiến lược dataset ngoài.
