# BÁO CÁO BUGFIX PHASE 7.4.4 — `EmIterationRecord` & `ForgetEmRunResult` SCHEMA

**Dự án:** Smart Classroom / AI Education Platform  
**Giai đoạn:** Phase 7.4.4 — Bugfix trước khi chạy lại benchmark BKT5  
**File sửa:** [phase7_4_4_bkt5_finetune.py](file:///E:/nam4/DA-hocmay/experiments/phase7/scripts/phase7_4_4_bkt5_finetune.py)  
**Verdict:** **`PASS`**

---

## 1. Nguyên nhân gốc (Root Cause)
- `phase7_4_4_bkt5_finetune.py` giả định sai tên một số thuộc tính khi xuất log CSV và kết quả JSON từ các dataclass của Phase 5 (`experiments/phase5/bkt/schemas.py` và `experiments/phase5/bkt/forget_em.py`):
  1. `EmIterationRecord` không có thuộc tính `max_param_delta`, mà có thuộc tính `warnings: list[str]`.
  2. `ForgetEmRunResult` không có thuộc tính `initial_params` hay `warnings`, mà có `init_params: Bkt5Params`, `boundary_warnings: list[str]`, và `diagnostic_warnings: list[str]` (phát hiện thêm khi chạy smoke test!).

## 2. Cấu trúc thực tế của `EmIterationRecord` & `ForgetEmRunResult`
- `EmIterationRecord` (`experiments/phase5/bkt/schemas.py`, dòng 64–70): `iteration: int`, `log_likelihood: float`, `ll_delta: float`, `params: dict[str, float]`, `warnings: list[str]`.
- `ForgetEmRunResult` (`experiments/phase5/bkt/forget_em.py`, dòng 109–122): `init_index`, `init_params`, `final_params`, `converged`, `iterations_run`, `final_log_likelihood`, `ll_monotonic_violations`, `is_valid_constraint`, `is_degenerate`, `boundary_warnings`, `diagnostic_warnings`, `history`.

## 3. File, dòng code và thay đổi trước/sau
File: [phase7_4_4_bkt5_finetune.py](file:///E:/nam4/DA-hocmay/experiments/phase7/scripts/phase7_4_4_bkt5_finetune.py)

1. **Dòng 131–143 (Iteration CSV logging):**
   - **Trước:** Cột `max_param_delta` và truy cập `rec.max_param_delta`.
   - **Sau:** Đổi thành cột `warnings` và ghi `";".join(rec.warnings)` theo đúng schema `EmIterationRecord`.
2. **Dòng 151 & 161–162 (JSON output):**
   - **Trước:** `run_res.initial_params.to_dict()` và `"warnings": run_res.warnings`.
   - **Sau:** `run_res.init_params.to_dict()` và `"boundary_warnings": run_res.boundary_warnings`, `"diagnostic_warnings": run_res.diagnostic_warnings`.

## 4. Kết quả kiểm thử sau sửa
1. `python -m py_compile experiments/phase7/scripts/phase7_4_4_bkt5_finetune.py`: **PASS** (`exit code 0`).
2. `python experiments/phase7/scripts/phase7_4_4_bkt5_finetune.py --help`: **PASS** (`exit code 0`).
3. **Smoke test trên dữ liệu thử nghiệm nhỏ (`20` HS × `5` bước, `max_iterations=10`):** **PASS** (`DONE in 0.07s`, `em_iteration_log.csv` có header `iteration,log_likelihood,ll_delta,p_l0,p_t,p_g,p_s,p_f,warnings` và `10` dòng log, `bkt5_result.json` ghi `ValNLL=0.277375`, đã dọn thư mục tạm `_smoke_test_tmp`).

## 5. Xác nhận an toàn
- Thuật toán EM, công thức Forget, likelihood, tiêu chí hội tụ và cấu hình `bkt5_research.json` **hoàn toàn không thay đổi**.
- Production baseline `(0.25, 0.15, 0.25, 0.10, 0.03, 0.70)`, dữ liệu Train/Val/Test và kết quả `BKT4` / `B1` **không bị thay đổi**.
- Chưa chạy 5 initialization đầy đủ của `BKT5` trong đợt bugfix này.

## 6. Lệnh PowerShell chạy lại 5 initialization (`Phase 7.4.4`)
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
