# BÁO CÁO TỔNG HỢP DUY NHẤT — PHASE 7 (`7.1 → 7.4.5` & QUYẾT ĐỊNH CHÍNH THỨC BKT)

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 7 — BKT Fine-tuning & Production Update  
**Ngày cập nhật:** `2026-12-14`  
**Trạng thái Phase 7 tổng thể:** **`NOT FULLY CLOSED`**  
- Nghiên cứu BKT trên dữ liệu công khai đến Phase 7.4.5: **`COMPLETED / PASS`**  
- **BKT5:** **`Primary Research Model`** (ASSISTments 2012–2013)  
- **BKT4:** **`Comparison / Ablation Model`**  
- **Production Update:** **`NOT APPROVED / NOT PERFORMED`**  
- **Internal Fine-tuning:** **`BLOCKED / WAITING FOR SUFFICIENT REAL STUDENT DATA`**  
- **Production Baseline (Bất biến tại [config.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/config.py#L30-L37)):** `P(L0)=0.25`, `P(T)=0.15`, `P(G)=0.25`, `P(S)=0.10`, `P(F)=0.03`, `CORRECT_THRESHOLD=0.70`

---

## 1. Tóm tắt điều hành & Quyết định chính thức

1. **BKT5** (`init_index = 3` trên ASSISTments 2012–2013) được chốt là **Mô hình Nghiên cứu Chính (Primary Research Model)** vì vượt BKT4 trên toàn bộ các chỉ số tổng thể của tập Test (`NLL`, `Brier`, `Accuracy`, `F1`, `AUC`, `ECE`).
2. **BKT4** (`P(F) = 0.0`) được bảo lưu nguyên vẹn làm **Mô hình Đối chứng (Comparison / Ablation Model)** để cô lập và đo tác động của Forget `P(F)`.
3. **Production Baseline** (`0.25, 0.15, 0.25, 0.10, 0.03`, threshold `0.70`) được **giữ nguyên bất biến** — chưa đưa tham số BKT5 từ ASSISTments lên production do chênh lệch miền dữ liệu (domain shift K-12 Mỹ vs Smart Classroom VN) và dữ liệu nội bộ hiện chưa đủ điều kiện kiểm chứng.
4. **Dữ liệu nội bộ (`aiclassroom`):** Tại thời điểm audit `2026-12-09T18:31:28Z`, mới có `18` quan sát hợp lệ (`NOT READY`). Không dùng `18` quan sát này hay dữ liệu test kỹ thuật `aiclassroom_phase6_test` để fine-tune.

---

## 2. Tổng hợp tiến độ Phase 7 (`7.1 → 7.4.5`)

| Giai đoạn | Mục tiêu | Kết quả | Điểm chính |
|---|---|---|---|
| **7.1** | Audit dữ liệu PostgreSQL nội bộ | **`NOT READY`** | `aiclassroom` có `140` users nhưng chỉ `18` obs hợp lệ (`16` HS, `16/54` topics, `0` chuỗi `>= 3`, `0` gap `>= 1d`). |
| **7.1R** | Audit đa dataset & tái sử dụng Phase 5 | **`PASS`** | Kế thừa `Experiment B1` (ASSISTments 2015, thiếu timestamp), module `batched_em.py` / `forget_em.py`; loại Junyi 2019–2024 Parquet (`1.187B` dòng) do thiếu `correct` & `Info_Content`. |
| **7.2** | Nghiên cứu dataset công khai cho BKT5 | **`PASS`** | Chọn **ASSISTments 2012–2013** (Tier 1, Figshare) vì đủ `user_id`, `skill_id`, `correct`, `start_time`/`end_time` và cùng miền K-12 Math với Phase 5. |
| **7.3** | Tải & Kiểm toán chuỗi thời gian 2012–2013 | **`PASS` (`READY FOR BKT5`)** | Tải `2012-2013-data-with-predictions-4-final.csv` (`3.01 GB`, `6,123,270` dòng). Có `385,864` gaps `>= 1 ngày` trên `143,710` chuỗi (`16,383` HS), điểm đúng sụt rõ sau gap (`-7.28 pp` đến `-11.34 pp`). |
| **7.4.1–7.4.2** | Tiền xử lý & Student-Grouped Split | **`PASS`** | Loại `3,411,457` thiếu `skill_id` và `211` fractional → `2,711,602` obs sạch (`29,018` HS, `265` skills, `378,628` chuỗi), sort theo `(student_id, skill_id, start_ts_ns, problem_log_id)`, chia `70/15/15` (`seed=42`, `0` leakage). |
| **7.4.3** | Benchmark Baseline & BKT4 (`P(F)=0`) | **`PASS`** | `5/5` init hội tụ; `BKT4` bị nén `P(T)=0.0560` do bỏ qua Forget. |
| **7.4.4** | Bugfix logging & Fine-tune BKT5 | **`PASS`** | Sửa `EmIterationRecord` (`warnings`) & `ForgetEmRunResult` (`init_params`) trong `phase7_4_4_bkt5_finetune.py`; chạy `5/5` init (`seed=42`, `init_index 0..4`) đều `converged=True`, `0` vi phạm LL, `0` suy biến. |
| **7.4.5** | Chọn mô hình & Đánh giá Test 1 lần | **`PASS`** | Chọn `init_index = 3` (`Val NLL = 0.5785748082558481`); BKT5 thắng BKT4 & Production Ref toàn diện trên Test (`n = 404,592`). |

---

## 3. Dữ liệu & Kiểm toán ASSISTments 2012–2013 (`7.3` & `7.4.1–7.4.2`)

- **Nguồn tải & Checksum:** Figshare `ASSISTments2012` (`DOI: 10.6084/m9.figshare.25310431.v2`), file `datasets/phase7/assistments_2012_2013/2012-2013-data-with-predictions-4-final.csv` (`3,009,494,391` bytes, `SHA-256 = 1d06aee9e649c5ba9db49052fe9a86e68d0c3ccb4709a7487289d7721f5464db`).
- **Tín hiệu Forget trước khi train (`post_gap_analysis.json`):**
  - `gap >= 1 ngày`: `385,864` gaps / `143,710` chuỗi / `16,383` HS / `1,285,307` obs sau gap (`0.7524 → 0.6796`, `-7.28 pp`).
  - `gap >= 7 ngày`: `280,648` gaps / `122,198` chuỗi / `13,954` HS (`0.7940 → 0.6875`, `-10.65 pp`).
  - `gap >= 14 ngày`: `199,082` gaps / `105,339` chuỗi / `12,143` HS (`0.8052 → 0.6917`, `-11.34 pp`).
- **Chia tập Student-Grouped (`seed = 42`, `0` leakage):**
  - **Train (70%):** `20,313` HS / `264,754` chuỗi / `1,898,545` obs (`pos=0.695229`, `gaps>=1d=269,693`)
  - **Validation (15%):** `4,353` HS / `56,812` chuỗi / `408,465` obs (`pos=0.694189`, `gaps>=1d=59,223`)
  - **Test (15%):** `4,352` HS / `57,062` chuỗi / `404,592` obs (`pos=0.697473`, `gaps>=1d=56,927`)

---

## 4. Kết quả Benchmark & Đánh giá Test (`7.4.3 → 7.4.5`)

### 4.1. Tham số & Kết quả tổng thể trên Test (`n = 404,592`)

| Mô hình | `P(L0)` | `P(T)` | `P(G)` | `P(S)` | `P(F)` | Val NLL ↓ | Test NLL ↓ | Test Brier ↓ | Test Acc ↑ | Test F1 ↑ | Test AUC ↑ | Test ECE ↓ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Production Ref** | 0.250000 | 0.150000 | 0.250000 | 0.100000 | 0.030000 | 0.623670 | 0.621353 | 0.215556 | 0.642136 | 0.727249 | 0.650382 | 0.111949 |
| **BKT4 EM (`init=2`)** | 0.633981 | 0.056045 | 0.402710 | 0.174613 | 0.000000 | 0.581428 | 0.578602 | 0.196140 | 0.713104 | 0.820042 | 0.658000 | 0.017941 |
| **BKT5 EM (`init=3`)** | **0.643897** | **0.091983** | **0.351518** | **0.167300** | **0.002559** | **0.578575** | **0.576100** | **0.195125** | **0.713492** | **0.820864** | **0.663791** | **0.012043** |

*(Độ ổn định 5 init của BKT5 từ `seed=42`: `range(Val NLL) = 1.48e-10`; tham số chính xác `init=3`: `P(L0)=0.6438966997, P(T)=0.0919834219, P(G)=0.3515175695, P(S)=0.1673000980, P(F)=0.0025585303`.)*

### 4.2. Đánh giá theo nhóm Temporal Gap trên Test

| Nhóm Gap | Số obs | Prod Ref (NLL / AUC / ECE) | BKT4 (NLL / AUC / ECE) | BKT5 (NLL / AUC / ECE) |
|---|---:|---|---|---|
| `< 1 ngày` | `290,603` | 0.5794 / 0.6674 / 0.0816 | 0.5559 / 0.6727 / 0.0285 | **0.5527 / 0.6793 / 0.0203** |
| `1–3 ngày` | `6,052` | 0.6576 / 0.6164 / 0.1084 | **0.6210 / 0.6406 / 0.0399** | 0.6232 / 0.6401 / 0.0551 |
| `3–7 ngày` | `9,803` | 0.6304 / 0.6231 / 0.0745 | **0.6120 / 0.6611** / 0.0592 | 0.6136 / 0.6601 / **0.0560** |
| `7–14 ngày` | `12,292` | 0.6144 / 0.6291 / 0.0779 | **0.5909 / 0.6753** / 0.0558 | 0.5912 / 0.6685 / **0.0498** |
| `>= 14 ngày` | `28,780` | 0.7814 / 0.5590 / 0.2665 | **0.5982 / 0.6450** / 0.0537 | 0.5988 / 0.6207 / **0.0210** |

### 4.3. Phân tích Forget & Đối chiếu `B1` (ASSISTments 2015)
- `P(F) = 0.002559` (~0.256%/ngày; giữ lại ~92.6% sau 30 ngày) giúp giải phóng `P(T)` khỏi mức nén `0.0560` lên `0.0920`, cải thiện toàn cục `NLL/AUC/ECE` và giảm >2.5x `ECE` ở nhóm `>= 14 ngày` (`0.0537 → 0.0210`), trong khi Production Ref `P(F)=0.03` sụp mạnh ở `>= 14 ngày` (`NLL=0.7814, ECE=0.2665`).
- Đối chiếu với `B1` của Phase 5 (`ASSISTments 2015`: `P(L0)=0.6821, P(T)=0.1489, P(G)=0.3843, P(S)=0.1330, P(F)=0.0`, `Test NLL=0.5477, AUC=0.6626`): cả hai nghiên cứu độc lập đều cho thấy domain shift rõ rệt so với Production Baseline (`L0=0.25`).

---

## 5. Roadmap tiếp theo & Bằng chứng An toàn

1. `Phase 5 – BKT Offline Research`: **COMPLETE** (`PASS WITH LIMITATIONS`).
2. `Phase 6 – Docker Integration Testing & E2E`: **CLOSED PASS WITH LIMITATIONS**.
3. `Phase 7 – BKT Fine-tuning & Production Update`: Nghiên cứu công khai **`COMPLETED / PASS`**; Fine-tuning nội bộ & Production Update **`BLOCKED / NOT APPROVED`** (**`NOT FULLY CLOSED`**).
4. `Technical Debt, Backend Completion, Frontend Completion`: **Tiếp tục triển khai song song**.
5. `Phase 8 – Validation & Regression` → `Production Readiness & Deployment`.

**Xác nhận hậu kiểm (`2026-12-14`):** `git diff --stat src/ai-service/app/config.py src/ai-service/app/scoring/` trống; toàn bộ artifacts BKT4/BKT5 (`benchmark_results.json`, `model_selection_manifest.json`, `final_test_comparison.json`) còn nguyên vẹn tại `experiments/phase7/results/phase7_4/`.
