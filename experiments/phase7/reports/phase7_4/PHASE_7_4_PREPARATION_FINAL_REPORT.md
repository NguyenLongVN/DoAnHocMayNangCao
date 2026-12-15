# BÁO CÁO CHUẨN BỊ PHASE 7.4 (`PHASE_7_4_PREPARATION_FINAL_REPORT`)

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 7.4.1–7.4.3 (Hoàn tất) & Chuẩn bị Phase 7.4.4 (Bàn giao Terminal cho người dùng)  
**Trạng thái BKT5:** **CHƯA CHẠY** (Đúng theo yêu cầu dừng trước Phase 7.4.4)  
**Production Baseline:** **KHÔNG THAY ĐỔI** (`P(L0)=0.25, P(T)=0.15, P(G)=0.25, P(S)=0.10, P(F)=0.03`, `CORRECT_THRESHOLD=0.70`)

---

## 1. Báo cáo cũ đã kế thừa
Đã kế thừa đầy đủ kết quả từ Phase 5 (`PHASE_5_DATASET_AUDIT.md`, `PHASE5_CHECKPOINT1_0_AUDIT.md`, `PHASE5_CHECKPOINT1_1_REPORT.md`, `CHECKPOINT_1_2_STAGE1..4`, `PHASE5_STAGE5_FINAL_BKT_EVALUATION.md`, `Experiment B1` và các module `batched_em.py`, `forget_em.py`, `evaluation.py`), Phase 7.1R (`experiments/phase7/reports/phase7_1r_multi_dataset_audit/`), Phase 7.2 (`experiments/phase7/reports/phase7_2_dataset_research/`) và Phase 7.3 (`experiments/phase7/reports/phase7_3_dataset_audit/`).

## 2. Dataset đầu vào & Checksum
- File nguồn: `datasets/phase7/assistments_2012_2013/2012-2013-data-with-predictions-4-final.csv`
- `SHA-256`: `1d06aee9e649c5ba9db49052fe9a86e68d0c3ccb4709a7487289d7721f5464db` (khớp 100% manifest Phase 7.3; giữ nguyên file gốc).

## 3. Chính sách & Kết quả Preprocessing (Phase 7.4.1)
- Báo cáo chi tiết: [PHASE_7_4_1_PREPROCESSING_REPORT.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_4/PHASE_7_4_1_PREPROCESSING_REPORT.md)
- Loại `3,411,457` dòng thiếu `skill_id` và `211` dòng fractional (`0.0078%`, không tự làm tròn); giữ `376` dòng `end_time < start_time` theo `start_time`; sort tất định theo `(student_id, skill_id, start_ts_ns, problem_log_id)`.
- Số observation hợp lệ sau xử lý: **`2,711,602`** (`29,018` học sinh, `265` skills, `378,628` chuỗi).

## 4. Thống kê Train / Validation / Test (Phase 7.4.2)
- Báo cáo chi tiết: [PHASE_7_4_2_SPLIT_REPORT.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_4/PHASE_7_4_2_SPLIT_REPORT.md)
- **Train:** `20,313` HS / `264,754` chuỗi / `1,898,545` obs (`pos=0.695229`, `gaps>=1d=269,693`)
- **Validation:** `4,353` HS / `56,812` chuỗi / `408,465` obs (`pos=0.694189`, `gaps>=1d=59,223`)
- **Test:** `4,352` HS / `57,062` chuỗi / `404,592` obs (`pos=0.697473`, `gaps>=1d=56,927`)
- Zero student leakage: **PASS** (`train_val_disjoint = train_test_disjoint = val_test_disjoint = true`).

## 5. Kết quả Baseline & BKT4 (`P(F)=0`) (Phase 7.4.3)
- Báo cáo chi tiết: [PHASE_7_4_3_BASELINE_BKT4_BENCHMARK.md](file:///E:/nam4/DA-hocmay/experiments/phase7/reports/phase7_4/PHASE_7_4_3_BASELINE_BKT4_BENCHMARK.md)
- **Baseline Production Ref (`0.25, 0.15, 0.25, 0.10, 0.03`):** Val NLL = `0.623670`, Test NLL = `0.621353`, Test AUC = `0.650382`, Test ECE = `0.111949`.
- **BKT4 EM (`P(F)=0`, 5/5 seeds hội tụ, `0` suy biến):** Selected (`init=2`) `P(L0)=0.633981, P(T)=0.056045, P(G)=0.402710, P(S)=0.174613`, Val NLL = `0.581428`, Test NLL = `0.578602`, Test AUC = `0.658000`, Test ECE = `0.017941`.

## 6. Chuẩn bị Phase 7.4.4 — Script & Lệnh Terminal cho Người dùng

### Script & Config đã chuẩn bị (đã kiểm tra cú pháp `--help`)
- Script: [phase7_4_4_bkt5_finetune.py](file:///E:/nam4/DA-hocmay/experiments/phase7/scripts/phase7_4_4_bkt5_finetune.py) (tái sử dụng `forget_em.py` của Phase 5, không dùng Test khi fitting).
- Config: [bkt5_research.json](file:///E:/nam4\DA-hocmay/experiments/phase7/configs/bkt5_research.json)
- **Môi trường & Dependencies:** Python `3.10.11` (`numpy`, `pandas`, `pyarrow`, `scipy`). Mở PowerShell tại thư mục gốc `E:\nam4\DA-hocmay`.

### Lệnh chạy 1 seed (`init-index 0`, seed `42`):
```powershell
cd E:\nam4\DA-hocmay
python experiments\phase7\scripts\phase7_4_4_bkt5_finetune.py `
  --train experiments\phase7\data\phase7_4\train `
  --validation experiments\phase7\data\phase7_4\validation `
  --config experiments\phase7\configs\bkt5_research.json `
  --seed 42 `
  --init-index 0 `
  --max-iterations 500 `
  --tolerance 1e-6 `
  --output experiments\phase7\results\phase7_4\bkt5_seed_42_init0
```

### Lệnh chạy đầy đủ 5 điểm khởi tạo (`init-index 0..4`):
```powershell
cd E:\nam4\DA-hocmay
0..4 | ForEach-Object {
  python experiments\phase7\scripts\phase7_4_4_bkt5_finetune.py `
    --train experiments\phase7\data\phase7_4\train `
    --validation experiments\phase7\data\phase7_4\validation `
    --config experiments\phase7\configs\bkt5_research.json `
    --seed 42 `
    --init-index $_ `
    --max-iterations 500 `
    --tolerance 1e-6 `
    --output "experiments\phase7\results\phase7_4\bkt5_seed_42_init$_"
}
```
- **Nếu bị gián đoạn giữa chừng:** Chỉ cần chạy lại đúng `--init-index` bị ngắt với cùng `--output`.
- **File đầu ra cần gửi lại Agent cho Phase 7.4.5:** Các thư mục `experiments\phase7\results\phase7_4\bkt5_seed_42_init*\` (gồm `bkt5_result.json`, `checkpoint_params.json`, `em_iteration_log.csv`).

## 7. Kế hoạch Phase 7.4.5 (Chưa thực hiện)
Sau khi người dùng chạy xong Phase 7.4.4 và gửi kết quả, Agent sẽ:
1. Chọn cấu hình BKT5 tốt nhất theo **Validation NLL** (kiểm tra hội tụ, đơn điệu LL, độ ổn định giữa 5 init).
2. Chạy đánh giá 1 lần duy nhất trên **Test** (`404,592` obs) và so sánh công bằng **Baseline vs BKT4 (`P(F)=0`) vs BKT5 (`P(F)>0`)** cả toàn cục lẫn 5 nhóm temporal gap (`<1d`, `1–3d`, `3–7d`, `7–14d`, `>=14d`).
3. Đối chiếu chéo với **B1** (ASSISTments 2015) và đánh giá domain shift trước khi bàn bất kỳ khuyến nghị nào cho Smart Classroom.

## 8. Hạn chế & Xác nhận an toàn
- `P(T)` trong `BKT4` bị nén xuống `0.0560` do bỏ qua Forget (`P(F)=0`).
- **Xác nhận:** Chưa chạy BKT5 EM; Production Baseline `(0.25, 0.15, 0.25, 0.10, 0.03, 0.70)` và code `src/` hoàn toàn bất biến.
