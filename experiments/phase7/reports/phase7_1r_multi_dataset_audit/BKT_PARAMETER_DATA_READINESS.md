# ĐÁNH GIÁ MỨC ĐỘ SẴN SÀNG THEO TỪNG THAM SỐ BKT (`BKT_PARAMETER_DATA_READINESS`)

## 1. Bảng đánh giá riêng từng tham số trên từng dataset

| Dataset | `P(L0)` | `P(T)` | `P(G)` | `P(S)` | `P(F)` | Giới hạn chính |
|---|---|---|---|---|---|---|
| **ASSISTments 2015** | **VERIFIED** *(đã fit B1: `0.6821`)* | **VERIFIED** *(đã fit B1: `0.1489`, `94.75%` cặp `>= 3`)* | **VERIFIED** *(đã fit B1: `0.3843`)* | **VERIFIED** *(đã fit B1: `0.1330`)* | **MISSING** *(không có timestamp)* | Thiếu `timestamp` & `question_id`; khác miền Smart Classroom |
| **Junyi 2019–2024** | **MISSING** *(thiếu `correct`)* | **MISSING** *(thiếu `correct` & skill)* | **MISSING** *(thiếu `correct`)* | **MISSING** *(thiếu `correct`)* | **MISSING** *(thiếu `correct`, `Info_Content`; làm tròn giờ + xen kẽ Video)* | Không dùng được cho EM có nhãn nếu chưa bổ sung metadata & `is_correct` |
| **Synthetic Forget (Stage 5)** | **VERIFIED** *(kiểm chứng thuật toán)* | **VERIFIED** *(kiểm chứng thuật toán)* | **VERIFIED** *(kiểm chứng thuật toán)* | **VERIFIED** *(kiểm chứng thuật toán)* | **VERIFIED** *(kiểm chứng thuật toán; `S9 err=0.00007`)* | Dữ liệu mô phỏng, không chứng minh hành vi học sinh thật |
| **PostgreSQL nội bộ (`aiclassroom`)** | **PARTIAL / INSUFFICIENT** (`16` HS, `16/54` topics) | **MISSING** (`0` chuỗi `len >= 3`) | **MISSING** (`18` obs không định danh) | **MISSING** (`18` obs không định danh) | **MISSING** (`0` chuỗi `gap >= 1 ngày`) | Cỡ mẫu quá nhỏ (`18` obs), không đa ngày |

## 2. Nhận định định danh tham số

- **BKT 4 tham số (`P(L0), P(T), P(G), P(S)`):** Chỉ **ASSISTments 2015** có đủ điều kiện định danh trên dữ liệu học sinh thật (và **đã hoàn tất** ở Phase 5 Stage 4 với kết quả `B1`).
- **Forget `P(F)` & BKT 5 tham số:** **Chưa có dataset học sinh thật nào trong kho hiện tại đủ điều kiện ước lượng `P(F)`**, vì ASSISTments 2015 thiếu timestamp, Junyi thiếu `correct` & `Info_Content`, còn PostgreSQL nội bộ có `0` chuỗi `gap >= 1 ngày`.
- **Chiến lược bắt buộc:** Theo **Phương án D** (không ép EM ước lượng tham số khi thiếu điều kiện dữ liệu), giữ nguyên `P(F) = 0.03` (baseline production đã kiểm định cơ chế toán học qua Synthetic Benchmark) trừ khi người dùng quyết định bổ sung một dataset công khai có đủ cả `(student_id, skill_id, correct, timestamp)` (ví dụ ASSISTments 2009/2012/2017 hoặc Junyi 2015/2019 full problem log).
