# BÁO CÁO PHASE 7.4.2 — CHIA TẬP THEO HỌC SINH (`STUDENT-GROUPED SPLIT`)

**Manifest & Validation:** [split_manifest.json](file:///E:/nam4/DA-hocmay/experiments/phase7/data/phase7_4/split_manifest.json), [split_validation.json](file:///E:/nam4/DA-hocmay/experiments/phase7/data/phase7_4/split_validation.json)  
**Random Seed:** `42` | **Tỷ lệ:** `70% Train / 15% Validation / 15% Test` theo `student_id`

## 1. Thống kê các tập dữ liệu

| Tập | Học sinh | Chuỗi `(student, skill)` | Quan sát | `unique_skills` | Tỷ lệ đúng | Số bước `gap >= 1 ngày` |
|---|---:|---:|---:|---:|---:|---:|
| **Train** | `20,313` (`70.00%`) | `264,754` | `1,898,545` | `264` | `0.695229` | `269,693` |
| **Validation** | `4,353` (`15.00%`) | `56,812` | `408,465` | `258` | `0.694189` | `59,223` |
| **Test** | `4,352` (`15.00%`) | `57,062` | `404,592` | `260` | `0.697473` | `56,927` |
| **Tổng cộng** | **`29,018`** | **`378,628`** | **`2,711,602`** | `265` | `0.695407` | `385,843` |

## 2. Kiểm tra chống rò rỉ dữ liệu (`split_validation.json`)

- `train_val_disjoint`: **`True`**
- `train_test_disjoint`: **`True`**
- `val_test_disjoint`: **`True`**
- `total_students_preserved`: **`True`** (`20,313 + 4,353 + 4,352 = 29,018`)
- `total_observations_preserved`: **`True`** (`1,898,545 + 408,465 + 404,592 = 2,711,602`)
- Chênh lệch tỷ lệ đúng giữa 3 tập rất nhỏ (`0.6942` – `0.6975`), không có hiện tượng mất cân bằng nghiêm trọng.
