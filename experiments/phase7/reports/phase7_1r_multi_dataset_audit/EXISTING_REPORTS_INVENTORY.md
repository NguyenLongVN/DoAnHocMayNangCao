# DANH MỤC BÁO CÁO ĐÃ ĐỌC & ĐỐI CHIẾU (`EXISTING_REPORTS_INVENTORY`)

**Giai đoạn:** Phase 7.1R — Multi-Dataset Readiness Audit & Research Reuse Assessment  
**Trạng thái:** READ-ONLY AUDIT

---

## 1. Xác minh các đường dẫn được yêu cầu kiểm tra (Mục 3.2)

| Đường dẫn trong yêu cầu | Tồn tại? | Đường dẫn thực tế tương đương | Ghi chú |
|---|---|---|---|
| `src/ai-service/phase5/PHASE_5_DATASET_AUDIT.md` | **Không** | [PHASE_5_DATASET_AUDIT.md](file:///E:/nam4/DA-hocmay/reports/phase5/PHASE_5_DATASET_AUDIT.md) | Nằm ở `reports/phase5/` |
| `experiments/phase5/reports/PHASE5_CHECKPOINT1_REPORT.md` | **Không** | [PHASE5_CHECKPOINT1_0_AUDIT.md](file:///E:/nam4/DA-hocmay/experiments/phase5/reports/PHASE5_CHECKPOINT1_0_AUDIT.md), [PHASE5_CHECKPOINT1_1_REPORT.md](file:///E:/nam4/DA-hocmay/experiments/phase5/reports/PHASE5_CHECKPOINT1_1_REPORT.md) | Tách thành báo cáo `1.0` và `1.1` |
| Báo cáo Stage 4 (BKT 4 tham số / EM) | **Có** | [CHECKPOINT_1_2_STAGE_4_REPORT.md](file:///E:/nam4/DA-hocmay/experiments/phase5/reports/CHECKPOINT_1_2_STAGE_4_REPORT.md) | Đầy đủ |
| Báo cáo Stage 5 (BKT 5 tham số / Forget) | **Có** | [PHASE5_STAGE5_FINAL_BKT_EVALUATION.md](file:///E:/nam4/DA-hocmay/experiments/phase5/reports/PHASE5_STAGE5_FINAL_BKT_EVALUATION.md) | Đầy đủ |
| `experiments/phase7/reports/phase7_1_data_audit/BKT_INTERNAL_DATA_AUDIT.md` | **Có** | [BKT_INTERNAL_DATA_AUDIT.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1_data_audit/BKT_INTERNAL_DATA_AUDIT.md) | Báo cáo gộp Phase 7.1 |
| `experiments/phase7/reports/phase7_1_data_audit/BKT_DATA_QUALITY.json` | **Có** | [BKT_DATA_QUALITY.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1_data_audit/BKT_DATA_QUALITY.json) | Đầy đủ |
| `experiments/phase7/reports/phase7_1_data_audit/BKT_TOPIC_COVERAGE.json` | **Có** | [BKT_TOPIC_COVERAGE.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1_data_audit/BKT_TOPIC_COVERAGE.json) | Đầy đủ |
| `experiments/phase7/reports/phase7_1_data_audit/BKT_TEMPORAL_COVERAGE.json` | **Có** | [BKT_TEMPORAL_COVERAGE.json](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1_data_audit/BKT_TEMPORAL_COVERAGE.json) | Đầy đủ |
| `experiments/phase7/reports/phase7_1_data_audit/BKT_FINE_TUNING_READINESS.md` | **Không** | Đã gộp vào [BKT_INTERNAL_DATA_AUDIT.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1_data_audit/BKT_INTERNAL_DATA_AUDIT.md) | Theo yêu cầu gộp 1 file ở Phase 7.1 |

---

## 2. Danh mục toàn bộ báo cáo Phase 5 & Phase 7 đã đọc

| File | Đường dẫn thực tế | Đã đọc toàn bộ? | Kết quả quan trọng | Trạng thái |
|---|---|---|---|---|
| `PHASE_5_DATASET_AUDIT.md` | [PHASE_5_DATASET_AUDIT.md](file:///E:/nam4/DA-hocmay/reports/phase5/PHASE_5_DATASET_AUDIT.md) | Có (313 dòng) | ASSISTments `708,631` dòng đủ cho BKT 4 tham số (thiếu timestamp); Junyi `1,187,428,574` dòng thiếu `correct` & `Info_Content` | `PASS WITH LIMITATIONS` (Nghiệm thu) |
| `PHASE5_CHECKPOINT1_0_AUDIT.md` | [PHASE5_CHECKPOINT1_0_AUDIT.md](file:///E:/nam4/DA-hocmay/experiments/phase5/reports/PHASE5_CHECKPOINT1_0_AUDIT.md) | Có (184 dòng) | Khóa ranh giới production `(0.25, 0.15, 0.25, 0.10, 0.03)`, cô lập `experiments/phase5/` | `PASS` (Nghiệm thu) |
| `PHASE5_CHECKPOINT1_1_REPORT.md` | [PHASE5_CHECKPOINT1_1_REPORT.md](file:///E:/nam4/DA-hocmay/experiments/phase5/reports/PHASE5_CHECKPOINT1_1_REPORT.md) | Có (202 dòng) | Tạo `A_common` (`707,954`), `B_common` (`683,311`), `19,350` học sinh chung, split `70/15/15` (`13,545/2,902/2,903`, seed `42`, zero leakage) | `PASS` (Nghiệm thu) |
| `CHECKPOINT_1_2_STAGE1_AUDIT.md` | [CHECKPOINT_1_2_STAGE1_AUDIT.md](file:///E:/nam4/DA-hocmay/experiments/phase5/reports/CHECKPOINT_1_2_STAGE1_AUDIT.md) | Có (76 dòng) | Phát hiện cần giữ `24,643` fractional đúng vị trí làm unlabeled trong Timeline B | `PASS` (Nghiệm thu) |
| `CHECKPOINT_1_2_STAGE_2_REPORT.md` | [CHECKPOINT_1_2_STAGE_2_REPORT.md](file:///E:/nam4/DA-hocmay/experiments/phase5/reports/CHECKPOINT_1_2_STAGE_2_REPORT.md) | Có (158 dòng) | Xây dựng Timeline A/B đồng nhất `707,954` dòng với `student_interaction_index`; `14/14` tests PASS | `PASS` (Nghiệm thu) |
| `CHECKPOINT_1_2_STAGE_3_REPORT.md` | [CHECKPOINT_1_2_STAGE_3_REPORT.md](file:///E:/nam4/DA-hocmay/experiments/phase5/reports/CHECKPOINT_1_2_STAGE_3_REPORT.md) | Có (232 dòng) | Thuật toán Forward-Backward & EM 4 tham số hỗ trợ missing emission (`learn`/`no_learn`), khớp production `< 1e-12`; `36/36` tests PASS | `PASS` (Nghiệm thu) |
| `CHECKPOINT_1_2_STAGE_4_REPORT.md` | [CHECKPOINT_1_2_STAGE_4_REPORT.md](file:///E:/nam4/DA-hocmay/experiments/phase5/reports/CHECKPOINT_1_2_STAGE_4_REPORT.md) | Có (250 dòng đầu + số liệu kế thừa) | Huấn luyện A/B1/B2 trên ASSISTments: **B1 tốt nhất** (`Test NLL=0.547662`, `AUC=0.662612`, `F1=0.844857`, `ECE=0.007369` vs Baseline `NLL=0.601635`) | `PASS WITH LIMITATIONS` (Nghiệm thu) |
| `PHASE5_STAGE5_FINAL_BKT_EVALUATION.md` | [PHASE5_STAGE5_FINAL_BKT_EVALUATION.md](file:///E:/nam4/DA-hocmay/experiments/phase5/reports/PHASE5_STAGE5_FINAL_BKT_EVALUATION.md) | Có (322 dòng) | Synthetic Forget Benchmark (11 kịch bản + Ablation `F0..F3`); khôi phục `P(F)` chính xác (`S9 err=0.00007`), chứng minh `F0` làm sụp `P(T)` và `F3b` phóng đại `P(F)`; `49/49` tests PASS | `PASS WITH LIMITATIONS` (Nghiệm thu) |
| `BKT_INTERNAL_DATA_AUDIT.md` | [BKT_INTERNAL_DATA_AUDIT.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_1_data_audit/BKT_INTERNAL_DATA_AUDIT.md) | Có (toàn bộ) | `aiclassroom` chỉ có `18` obs hợp lệ (`16` HS, `16/54` topics, `0` chuỗi `>= 3`, `0` gap `>= 1d`) | `NOT READY` (Nghiệm thu) |

*(Ngoài ra đã ghi nhận sự tồn tại của các báo cáo Phase 1–4 ở root và Phase 6 tại `experiments/phase6/reports/PHASE6_DOCKER_INTEGRATION_FINAL_REPORT.md`.)*
