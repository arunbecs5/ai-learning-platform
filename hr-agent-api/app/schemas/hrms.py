from __future__ import annotations

from pydantic import BaseModel


class EmployeeRef(BaseModel):
    id: int
    employee_code: str
    first_name: str
    last_name: str


class AttendanceBreakdown(BaseModel):
    status: str
    days: int
    late_minutes: int


class AttendanceResponse(BaseModel):
    employee: EmployeeRef
    period: str
    breakdown: list[AttendanceBreakdown]


class LeaveBalance(BaseModel):
    name: str
    entitled: float
    used: float
    remaining: float


class DemoSummary(BaseModel):
    employees: int
    attendance_records: int
    late_this_month: int
    absent_this_month: int
    tokens: int
    estimated_cost: float
