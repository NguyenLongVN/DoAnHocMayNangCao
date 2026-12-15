# BÁO CÁO XÁC MINH & CẬP NHẬT TÀI LIỆU QUYẾT ĐỊNH BKT (`PHASE_7_BKT_DECISION_UPDATE_REPORT`)

**Ngày kiểm tra:** `2026-12-14`  
**Verdict:** **`PASS`**

---

## 1. Các file đã đọc & đối chiếu
- `src/ai-service/app/config.py` (dòng 25–45)
- `experiments/phase7/results/phase7_4/bkt5_final_eval/model_selection_manifest.json`
- `experiments/phase7/results/phase7_4/bkt5_final_eval/final_test_comparison.csv`
- `experiments/phase7/results/phase7_4/baseline_bkt4/benchmark_results.json`
- Các báo cáo Phase 5, Phase 6 và Phase 7 (`7.1`, `7.1R`, `7.2`, `7.3`, `7.4.1–7.4.5`) đã đọc trong phiên làm việc.

## 2. Các file đã tạo / cập nhật
- **Tạo mới:** [PHASE_7_BKT_RESEARCH_DECISION.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/PHASE_7_BKT_RESEARCH_DECISION.md)
- **Cập nhật nhất quán:** [PHASE7_MASTER_REPORT.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/PHASE7_MASTER_REPORT.md) (cập nhật header trạng thái Phase 7 = `NOT FULLY CLOSED` và liên kết tới quyết định chính thức)
- **Tạo mới:** [PHASE_7_BKT_DECISION_UPDATE_REPORT.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/PHASE_7_BKT_DECISION_UPDATE_REPORT.md)

## 3. Các quyết định đã được ghi nhận
- **BKT5 (`init=3`):** `Primary Research Model` (`P(L0)=0.6438966997, P(T)=0.0919834219, P(G)=0.3515175695, P(S)=0.1673000980, P(F)=0.0025585303`, Test `NLL=0.576100, AUC=0.663791, ECE=0.012043`).
- **BKT4 (`P(F)=0`):** `Comparison / Ablation Model` (`Test NLL=0.578602, AUC=0.658000, ECE=0.017941`).
- **Production BKT:** Giữ nguyên `(0.25, 0.15, 0.25, 0.10, 0.03, 0.70)`.
- **Phase 7 tổng thể:** `NOT FULLY CLOSED` (`Internal Fine-tuning = BLOCKED / WAITING FOR SUFFICIENT REAL STUDENT DATA`, `Production Update = NOT APPROVED / NOT PERFORMED`).

## 4. Bằng chứng kiểm tra hậu kiểm
- **Production Baseline bất biến:** `git diff --stat src/ai-service/app/config.py src/ai-service/app/scoring/` trống; đọc trực tiếp `config.py` dòng 30–37 xác nhận `0.70, 0.25, 0.15, 0.25, 0.10, 0.03`.
- **BKT4/BKT5 artifacts bảo toàn:** `Test-Path` trả về `True` cho `benchmark_results.json`, `final_test_comparison.json`, `model_selection_manifest.json`.
- **Đối chiếu số liệu prompt vs artifact:** Khớp 100% tới 10 chữ số thập phân với `model_selection_manifest.json` (`init_index = 3`) và `final_test_comparison.csv`.
- **Không chạy lại EM/fine-tune**, không tải dataset mới, không sửa code/DB/schema.
