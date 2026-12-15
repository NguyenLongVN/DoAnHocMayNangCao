# BÁO CÁO PHASE 7.4.5 — BKT5 MODEL SELECTION & FINAL TEST EVALUATION

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 7.4.5 — BKT5 Model Selection & Final Test Evaluation (ASSISTments 2012–2013)  
**Ngày hoàn thành:** `2026-12-14`  
**Production Baseline (Bất biến):** `P(L0)=0.25, P(T)=0.15, P(G)=0.25, P(S)=0.10, P(F)=0.03, CORRECT_THRESHOLD=0.70`

---

## 1. Kiểm tra Artifacts & Độ ổn định 5 Initialization (`seed = 42`, `init-index 0..4`)

*(Lưu ý phương pháp luận: Đây là 5 điểm khởi tạo khác nhau sinh từ cùng `seed = 42`, không phải 5 random seeds độc lập.)*

Artifact tổng hợp: [model_selection_manifest.json](file:///E:/nam4/DA-hocmay/experiments/phase7/results/phase7_4/bkt5_final_eval/model_selection_manifest.json)

| `init_index` | Iter | Converged | LL Violations | Valid / Non-Degenerate | Warnings | Train LL | Validation NLL (đầy đủ) | Val AUC | `P(L0)` | `P(T)` | `P(G)` | `P(S)` | `P(F)` |
|---:|---:|:---:|---:|:---:|:---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 0 | 129 | True | 0 | True / True | `[]` | -1,097,044.01500133 | `0.5785748082796262` | 0.663456 | 0.64389674 | 0.09198343 | 0.35151753 | 0.16730011 | 0.00255853 |
| 1 | 113 | True | 0 | True / True | `[]` | -1,097,044.01500139 | `0.5785748082578469` | 0.663456 | 0.64389670 | 0.09198342 | 0.35151757 | 0.16730010 | 0.00255853 |
| 2 | 139 | True | 0 | True / True | `[]` | -1,097,044.01500104 | `0.5785748083764157` | 0.663456 | 0.64389692 | 0.09198345 | 0.35151739 | 0.16730016 | 0.00255853 |
| **3 (Chọn)** | **138** | **True** | **0** | **True / True** | **`[]`** | **-1,097,044.01500140** | **`0.5785748082558481`** | **0.663456** | **0.64389670** | **0.09198342** | **0.35151757** | **0.16730010** | **0.00255853** |
| 4 | 127 | True | 0 | True / True | `[]` | -1,097,044.01500096 | `0.5785748084034452` | 0.663456 | 0.64389696 | 0.09198346 | 0.35151735 | 0.16730017 | 0.00255853 |

- **Độ ổn định:** Cả `5/5` initialization hội tụ về cùng một cực đại toàn cục (`range(Val NLL) = 1.48e-10`, `range(P(L0)) = 2.65e-7`, `range(P(T)) = 3.96e-8`, `range(P(F)) = 1.69e-9`).
- **Quyết định chọn & khóa mô hình:** Chọn **`init_index = 3`** (Validation NLL thấp nhất ở độ chính xác đầy đủ: `0.5785748082558481`, đồng thời có Validation AUC cao nhất `0.6634556556678877`). Không điều chỉnh tham số sau khi chấm Test.

---

## 2. Kết quả đánh giá một lần trên Test (`404,592` quan sát)

Script: [phase7_4_5_eval.py](file:///E:/nam4/DA-hocmay/experiments/phase7/scripts/phase7_4_5_eval.py)  
Artifacts: [final_test_comparison.json](file:///E:/nam4/DA-hocmay/experiments/phase7/results/phase7_4/bkt5_final_eval/final_test_comparison.json), [final_test_comparison.csv](file:///E:/nam4/DA-hocmay/experiments/phase7/results/phase7_4/bkt5_final_eval/final_test_comparison.csv)

| Mô hình | `P(L0)` | `P(T)` | `P(G)` | `P(S)` | `P(F)` | Val NLL ↓ | Test NLL ↓ | Test Brier ↓ | Test Acc ↑ | Test F1 ↑ | Test AUC ↑ | Test ECE ↓ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Production Ref** | 0.250000 | 0.150000 | 0.250000 | 0.100000 | 0.030000 | 0.623670 | 0.621353 | 0.215556 | 0.642136 | 0.727249 | 0.650382 | 0.111949 |
| **BKT4 EM (`P(F)=0`)** | 0.633981 | 0.056045 | 0.402710 | 0.174613 | 0.000000 | 0.581428 | 0.578602 | 0.196140 | 0.713104 | 0.820042 | 0.658000 | 0.017941 |
| **BKT5 EM (Chọn `init=3`)** | **0.643897** | **0.091983** | **0.351518** | **0.167300** | **0.002559** | **0.578575** | **0.576100** | **0.195125** | **0.713492** | **0.820864** | **0.663791** | **0.012043** |

- So với **BKT4**: BKT5 cải thiện toàn bộ các chỉ số tổng thể trên Test: `NLL` giảm `-0.002502` (`0.578602 → 0.576100`), `AUC` tăng `+0.005791` (`0.658000 → 0.663791`), `ECE` giảm `-0.005898` (`0.017941 → 0.012043`, giảm `32.9%` sai số hiệu chuẩn), `Brier` giảm `-0.001015`.
- So với **Production Ref**: BKT5 giảm `Test NLL` từ `0.621353` xuống `0.576100` (`-7.28%`), tăng `AUC` `+0.013409`, giảm `ECE` hơn `9.3x` (`0.111949 → 0.012043`).

---

## 3. Đánh giá theo Temporal Gap trên Test

| Nhóm Gap (follow-up) | Số obs | Pos Rate | Prod Ref (NLL / AUC / ECE) | BKT4 (NLL / AUC / ECE) | BKT5 (NLL / AUC / ECE) | So sánh BKT5 vs BKT4 |
|---|---:|---:|---|---|---|---|
| **`< 1 ngày`** | `290,603` | 0.7167 | 0.5794 / 0.6674 / 0.0816 | 0.5559 / 0.6727 / 0.0285 | **0.5527 / 0.6793 / 0.0203** | BKT5 tốt hơn rõ cả NLL (`-0.0033`), AUC (`+0.0066`), ECE (`-0.0082`) |
| **`1–3 ngày`** | `6,052` | 0.6580 | 0.6576 / 0.6164 / 0.1084 | **0.6210 / 0.6406 / 0.0399** | 0.6232 / 0.6401 / 0.0551 | BKT5 NLL cao hơn nhẹ (`+0.0022`) |
| **`3–7 ngày`** | `9,803` | 0.6639 | 0.6304 / 0.6231 / 0.0745 | **0.6120 / 0.6611** / 0.0592 | 0.6136 / 0.6601 / **0.0560** | NLL hơn `+0.0016`, ECE tốt hơn (`-0.0032`) |
| **`7–14 ngày`** | `12,292` | 0.6796 | 0.6144 / 0.6291 / 0.0779 | **0.5909 / 0.6753** / 0.0558 | 0.5912 / 0.6685 / **0.0498** | NLL xấp xỉ (`+0.0004`), ECE tốt hơn (`-0.0060`) |
| **`>= 14 ngày`** | `28,780` | 0.6891 | 0.7814 / 0.5590 / 0.2665 | **0.5982 / 0.6450** / 0.0537 | 0.5988 / 0.6207 / **0.0210** | NLL xấp xỉ (`+0.0006`), **ECE giảm >2.5x (`0.0537 → 0.0210`)** |

---

## 4. Phân tích Forget (`P(F) = 0.002559`)

1. **Ý nghĩa thực nghiệm của `P(F) ≈ 0.002559` (~0.256%/ngày):**
   - Không được kết luận `P(F) = 0` chỉ vì giá trị nhỏ: với `P(F) = 0.002559`, sau 30 ngày xác suất giữ kiến thức là `(1 - 0.002559)^30 ≈ 0.926` (suy giảm ~`7.4%`), nhẹ hơn rất nhiều so với mức production `0.03`/ngày (`0.97^30 ≈ 0.401`, suy giảm ~`59.9%` — nguyên nhân khiến Production Ref sụp nặng ở nhóm `>= 14 ngày` với `NLL = 0.7814, ECE = 0.2665`).
   - Quan trọng nhất: việc cho phép `P(F) > 0` đã **giải phóng `P(T)` khỏi trạng thái bị nén** (`0.0560 → 0.0920`) và giảm `P(G)` (`0.4027 → 0.3515`), giúp BKT5 đạt `NLL`, `AUC` và `ECE` tổng thể tốt hơn BKT4, đồng thời cải thiện mạnh hiệu chuẩn `ECE` ở nhóm `>= 14 ngày` (`0.0537 → 0.0210`).
2. **Vì sao BKT5 có NLL cao hơn BKT4 rất nhẹ (`+0.0004` – `+0.0022`) ở các nhóm `>= 1 ngày` nhưng thắng ở `< 1 ngày` (`-0.0033`)?**
   - Trong dữ liệu ASSISTments 2012–2013, `83.6%` (`290,603 / 347,530`) quan sát follow-up có `gap < 1 ngày`, nên tối đa hóa Log-Likelihood toàn cục ưu tiên cân bằng giữa `(P(T)=0.0920, P(F)=0.00256)` trên toàn tập hơn là chỉ tối ưu riêng nhóm `>= 1 ngày`.
   - Mặt khác, độ sụt giảm điểm đúng sau gap (`-7.28 pp` đến `-11.34 pp`) là **tương quan quan sát sau khoảng nghỉ**, có thể chịu thêm tác động từ việc `55.71%` dòng CSV gốc thiếu `skill_id` hoặc việc giáo viên giao bài khó hơn/ôn tập khi quay lại, chứ không thuần túy 100% do suy giảm trí nhớ nhân quả.

---

## 5. Đối chiếu với B1 (ASSISTments 2015) & Domain Shift

| Thí nghiệm | Dataset & Protocol | `P(L0)` | `P(T)` | `P(G)` | `P(S)` | `P(F)` | Test NLL | Test AUC | Test ECE |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **B1 (Phase 5)** | ASSISTments 2015 (`sequence_id`, không timestamp, Timeline B `learn`) | 0.682109 | 0.148864 | 0.384326 | 0.133030 | 0.0 *(cố định)* | 0.547662 | 0.662612 | 0.007369 |
| **BKT5 (Phase 7.4.5)** | ASSISTments 2012–2013 (`skill_id`, có `start_time`, `n=404,592`) | 0.643897 | 0.091983 | 0.351518 | 0.167300 | 0.002559 | 0.576100 | 0.663791 | 0.012043 |

- Không thể so sánh trực tiếp NLL giữa hai bảng vì khác dataset, khác tập kỹ năng (`100` Skill Builders vs `265` skills) và khác thời gian thu thập.
- Tuy nhiên cả hai nghiên cứu độc lập trên ASSISTments đều cho thấy điểm chung quan trọng về **domain shift so với Production Baseline `(0.25, 0.15, 0.25, 0.10, 0.03)`**: học sinh trên ASSISTments có `P(L0) ≈ 0.64–0.68` và `P(G) ≈ 0.35–0.38`, và `P(F)` ước lượng trên dữ liệu thật (`0.0026`/ngày) thấp hơn đáng kể so với giả định `0.03`/ngày.

---

## 6. Verdict cuối cùng Phase 7.4.5

1. **Research Benchmark Verdict:** **`PASS`** — Quy trình chuẩn bị dữ liệu, khóa mô hình trên Validation (`5/5` hội tụ sạch, `0` vi phạm LL), và đánh giá 1 lần trên Test đều hợp lệ, tái lập được, không rò rỉ dữ liệu.
2. **BKT5 có cải thiện trên Test so với BKT4 không?** **CÓ** về tổng thể (`Test NLL: 0.578602 → 0.576100`, `AUC: 0.658000 → 0.663791`, `ECE: 0.017941 → 0.012043`) và đặc biệt ở `< 1 ngày` + hiệu chuẩn `ECE` ở `>= 7 ngày` / `>= 14 ngày`; đồng thời giải phóng `P(T)` từ `0.0560` lên `0.0920`.
3. **Đã đủ bằng chứng đề xuất Production Update cho Smart Classroom chưa?** **CHƯA.**
   - Lý do: Tham số `(0.6439, 0.0920, 0.3515, 0.1673, 0.0026)` phản ánh phân phối K-12 Math Mỹ trên ASSISTments 2012–2013, trong khi dữ liệu nội bộ Smart Classroom (`aiclassroom`) tại Phase 7.1 mới chỉ có `18` quan sát hợp lệ (`NOT READY`). Không được đưa tham số ASSISTments vào thay thế `src/ai-service/app/config.py` khi chưa có dữ liệu kiểm chứng trên học sinh Smart Classroom.

### Khuyến nghị bước tiếp theo
- Giữ nguyên **Production Baseline `(0.25, 0.15, 0.25, 0.10, 0.03, 0.70)`** trong hệ thống đang chạy.
- Nếu muốn tiếp tục nghiên cứu offline trên ASSISTments 2012–2013: có thể thử nghiệm thêm **5 random seeds độc lập** hoặc **kiểm tra độ nhạy `P(F)` theo từng nhóm kỹ năng / L2 prior**, hoặc thu thập đủ dữ liệu thật trên Smart Classroom trước khi mở Phase Production Calibration.
