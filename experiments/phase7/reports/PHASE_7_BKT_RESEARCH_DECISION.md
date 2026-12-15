# QUYẾT ĐỊNH CHÍNH THỨC VỀ NGHIÊN CỨU BKT & TRẠNG THÁI PHASE 7 (`PHASE_7_BKT_RESEARCH_DECISION`)

**Dự án:** Smart Classroom / AI Education Platform  
**Ngày ghi nhận:** `2026-12-14`  
**Trạng thái Phase 7 tổng thể:** **`NOT FULLY CLOSED`** *(Nghiên cứu công khai đến Phase 7.4.5: `COMPLETED / PASS`; Fine-tuning nội bộ & Production Update: `BLOCKED / WAITING FOR SUFFICIENT REAL STUDENT DATA`)*

---

## 1. Executive Summary

Tài liệu này ghi nhận các quyết định chính thức đối với mô hình Bayesian Knowledge Tracing (BKT) sau khi hoàn tất chuỗi nghiên cứu trên dữ liệu công khai đến **Phase 7.4.5**:

1. **BKT5** (`init_index = 3` trên ASSISTments 2012–2013) được chốt là **Mô hình Nghiên cứu Chính (Primary Research Model)**.
2. **BKT4** (`P(F) = 0.0`) được giữ lại làm **Mô hình Đối chứng (Comparison / Ablation Model)**.
3. **Production Baseline** (`P(L0)=0.25, P(T)=0.15, P(G)=0.25, P(S)=0.10, P(F)=0.03, CORRECT_THRESHOLD=0.70`) được **giữ nguyên bất biến** tại [config.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/config.py#L30-L37).
4. **Chưa thực hiện fine-tuning bằng dữ liệu học sinh nội bộ** và **chưa cập nhật bất kỳ tham số nào lên Production** vì dữ liệu nội bộ tại thời điểm audit chưa đủ điều kiện.

---

## 2. Tổng quan tiến độ Phase 5, Phase 6 và Phase 7

| Giai đoạn | Phạm vi | Trạng thái chính thức |
|---|---|---|
| **Phase 5** | BKT Offline Research (ASSISTments 2015 `B1`, Synthetic Forget Benchmark 11 kịch bản + Ablation) | **COMPLETE** (`PASS WITH LIMITATIONS`) |
| **Phase 6** | Docker Integration Testing & E2E Verification (`C1 → C3.4.7R`) | **CLOSED PASS WITH LIMITATIONS** (`F-01/F-02/F-04/F-06/F-11 VERIFIED`) |
| **Phase 7 (7.1 → 7.4.5)** | Kiểm toán nội bộ, chọn & tải ASSISTments 2012–2013, Benchmark Baseline/BKT4/BKT5 | **Nghiên cứu công khai: `COMPLETED / PASS`**; **Phase 7 tổng thể: `NOT FULLY CLOSED`** |

---

## 3. Kết quả nghiên cứu BKT4 (`Phase 7.4.3`)

- **Dataset:** `ASSISTments 2012-2013` (`1,898,545` Train / `408,465` Validation / `404,592` Test).
- **Tham số chọn (`init_index = 2`, cố định `P(F) = 0.0`):** `P(L0) = 0.633981`, `P(T) = 0.056045`, `P(G) = 0.402710`, `P(S) = 0.174613`.
- **Kết quả Test:** `NLL = 0.578602`, `Brier = 0.196140`, `Accuracy = 0.713104`, `F1 = 0.820042`, `AUC = 0.658000`, `ECE = 0.017941`.
- **Phát hiện:** Do cố định `P(F) = 0.0`, `P(T)` bị nén xuống `0.056045` vì EM phải hấp thụ sai số quên sau khoảng nghỉ dài vào tốc độ học thấp và `P(S)` cao (`0.1746`).

---

## 4. Kết quả nghiên cứu BKT5 (`Phase 7.4.4–7.4.5`)

- **Quá trình chọn mô hình (`seed = 42`, `init_index 0..4`):** `5/5` initialization hội tụ (`ll_monotonic_violations = 0`, `is_valid_constraint = True`, `is_degenerate = False`, `warnings = []`), chọn **`init_index = 3`** theo Validation NLL thấp nhất (`0.5785748082558481`).
- **Tham số BKT5 nghiên cứu đã khóa (KHÔNG phải tham số Production):**

| Parameter | Value |
|---|---:|
| `P(L0)` | `0.6438966997` |
| `P(T)` | `0.0919834219` |
| `P(G)` | `0.3515175695` |
| `P(S)` | `0.1673000980` |
| `P(F)` | `0.0025585303` |

- **Kết quả Test (`n = 404,592`):** `NLL = 0.576100`, `Brier = 0.195125`, `Accuracy = 0.713492`, `F1 = 0.820864`, `AUC = 0.663791`, `ECE = 0.012043`.

---

## 5. So sánh BKT4 và BKT5 (và đối chiếu Production Ref)

| Mô hình | Test NLL ↓ | Test Brier ↓ | Test Acc ↑ | Test F1 ↑ | Test AUC ↑ | Test ECE ↓ |
|---|---:|---:|---:|---:|---:|---:|
| **Production Ref (`0.25, 0.15, 0.25, 0.10, 0.03`)** | 0.621353 | 0.215556 | 0.642136 | 0.727249 | 0.650382 | 0.111949 |
| **BKT4 (`P(F) = 0.0`)** | 0.578602 | 0.196140 | 0.713104 | 0.820042 | 0.658000 | 0.017941 |
| **BKT5 (`P(F) = 0.002559`)** | **0.576100** | **0.195125** | **0.713492** | **0.820864** | **0.663791** | **0.012043** |

- BKT5 vượt BKT4 toàn diện trên Test (`NLL -0.002502`, `AUC +0.005791`, `ECE -0.005898`), giải phóng `P(T)` từ `0.0560` lên `0.0920`, và cải thiện mạnh hiệu chuẩn `ECE` ở nhóm nghỉ dài (`>= 14 ngày`: `0.0537 → 0.0210`).

---

## 6. Quyết định BKT5 là Primary Research Model

- **Quyết định:** Chốt **BKT5** là mô hình nghiên cứu chính (`Primary Research Model`) cho các thử nghiệm tiếp theo của Phase 7 và làm chuẩn quy trình khi hệ thống thu thập đủ dữ liệu học sinh nội bộ.

---

## 7. Quyết định giữ BKT4 làm Comparison Model

- **Quyết định:** Giữ lại **BKT4** làm mô hình đối chứng (`Comparison / Ablation Model`) để đo lường tác động riêng biệt của cơ chế Forget `P(F)`. Không xóa mã nguồn, script, kết quả benchmark hoặc báo cáo `Phase 7.4.1–7.4.3`, và không phát triển BKT4 thành nhánh nghiên cứu chính độc lập ở thời điểm hiện tại.

---

## 8. Production Baseline được bảo toàn

- Bộ tham số đang chạy trong [config.py](file:///E:/nam4/DA-hocmay/src/ai-service/app/config.py#L30-L37) giữ nguyên tuyệt đối:
  - `P(L0) = 0.25`, `P(T) = 0.15`, `P(G) = 0.25`, `P(S) = 0.10`, `P(F) = 0.03`, `CORRECT_THRESHOLD = 0.70`.
- Không thay đổi công thức BKT/Forget hay chuyển sang per-skill parameters.

---

## 9. Internal Dataset Readiness (`Phase 7.1 & 7.1R`)

- Tại thời điểm audit `2026-12-09T18:31:28Z`, database nội bộ `aiclassroom` chỉ có **`18` quan sát hợp lệ** từ `16` học sinh trên `16/54` topics, `0` chuỗi độ dài `>= 3` và `0` chuỗi có khoảng nghỉ `>= 1 ngày` (`NOT READY`).
- Không sử dụng `18` quan sát này hay dữ liệu synthetic test (`aiclassroom_phase6_test`) để fine-tune BKT. *(Lưu ý: đây là ảnh chụp tại thời điểm audit trước đó, không khẳng định dữ liệu nội bộ mãi mãi chỉ dừng ở 18 quan sát.)*

---

## 10. Lý do chưa thực hiện Production Update

1. **Domain shift:** Tham số BKT5 (`L0 ≈ 0.644, G ≈ 0.352`) học từ học sinh K-12 Mỹ trên ASSISTments 2012–2013, không đại diện trực tiếp cho học sinh Smart Classroom Việt Nam. Áp đặt `L0 = 0.64` vào production có rủi ro bỏ sót lỗ hổng kiến thức của học sinh mới học chủ đề.
2. **Chưa có bằng chứng kiểm chứng nội bộ:** Thiếu dữ liệu học sinh thật trên Smart Classroom để chứng minh tham số mới cải thiện dự đoán và hiệu chuẩn trên người học thực tế.

---

## 11. Điều kiện để tiếp tục fine-tuning bằng dữ liệu nội bộ

1. Audit lại dữ liệu PostgreSQL thực tế khi đã tích lũy đủ học sinh thật, chuỗi đa lượt (`>= 3–5` quan sát/`(student, topic)`) và khoảng nghỉ đa ngày (`gap >= 1 ngày` có quan sát sau gap).
2. Kiểm tra correctness, timestamp UTC và phân phối temporal gaps.
3. Chia `Train / Validation / Test` theo `student_id` để tránh leakage, chạy song song BKT4 và BKT5 trên cùng bộ dữ liệu nội bộ.
4. Chỉ đề xuất Production Update khi có bằng chứng vượt trội rõ ràng trên tập Test nội bộ và được phê duyệt chính thức.

---

## 12. Các Artifact và Script cần bảo lưu

- **Phase 5:** `experiments/phase5/bkt/batched_em.py`, `forget_em.py`, `evaluation.py`, `schemas.py` và kết quả `B1`.
- **Phase 7.4 Scripts & Config:** `experiments/phase7/scripts/phase7_4_1_and_2_preprocess_split.py`, `phase7_4_3_baseline_bkt4_benchmark.py`, `phase7_4_4_bkt5_finetune.py`, `phase7_4_5_eval.py`, `experiments/phase7/configs/bkt5_research.json`.
- **Phase 7.4 Artifacts & Reports:** `experiments/phase7/results/phase7_4/baseline_bkt4/*`, `experiments/phase7/results/phase7_4/bkt5_seed_42_init0..4/*`, `experiments/phase7/results/phase7_4/bkt5_final_eval/*`, và toàn bộ báo cáo trong `experiments/phase7/reports/`.

---

## 13. Công việc còn lại của Phase 7

- **Internal Fine-tuning:** `BLOCKED / WAITING FOR SUFFICIENT REAL STUDENT DATA`.
- **Production Update:** `NOT APPROVED / NOT PERFORMED`.

---

## 14. Ảnh hưởng tới Roadmap phát triển sản phẩm

Theo đúng lộ trình đã thống nhất:
1. `Phase 5 – BKT Offline Research`: **COMPLETE**.
2. `Phase 6 – Docker Integration Testing & E2E`: **CLOSED PASS WITH LIMITATIONS**.
3. `Phase 7 – BKT Fine-tuning & Production Update`: Nghiên cứu công khai **COMPLETED / PASS**; phần fine-tuning nội bộ & Production Update **chờ đủ dữ liệu thật** (`NOT FULLY CLOSED`).
4. `Technical Debt, Backend Completion, Frontend Completion`: **Tiếp tục triển khai song song** (không bị chặn bởi việc thiếu dữ liệu BKT nội bộ).
5. `Phase 8 – Validation & Regression`: Thực hiện sau khi hoàn thiện các nhánh sản phẩm và chốt quyết định BKT phù hợp.
6. `Production Readiness & Deployment`.

---

## 15. Kết luận và Trạng thái Nghiệm thu

- Nghiên cứu BKT trên dữ liệu công khai đến Phase 7.4.5: **`COMPLETED / PASS`**.
- **BKT5:** `Primary Research Model`.
- **BKT4:** `Comparison Model`.
- **Production Update:** `NOT APPROVED / NOT PERFORMED`.
- **Internal Fine-tuning:** `BLOCKED / WAITING FOR SUFFICIENT REAL STUDENT DATA`.
- **Phase 7 tổng thể:** **`NOT FULLY CLOSED`**.
