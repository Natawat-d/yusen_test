"""Request/response bodies."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from .models import User

Role = Literal["admin", "user"]


class UserOut(BaseModel):
    id: int
    username: str
    display_name: str
    role: Role
    is_active: bool
    created_at: datetime
    last_login_at: datetime | None

    @classmethod
    def of(cls, user: User) -> "UserOut":
        return cls.model_validate(user, from_attributes=True)


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class ChangePasswordIn(BaseModel):
    current_password: str = Field(max_length=256)
    new_password: str = Field(max_length=256)


class UserCreateIn(BaseModel):
    username: str = Field(min_length=3, max_length=64, pattern=r"^[A-Za-z0-9._-]+$")
    display_name: str = Field(default="", max_length=128)
    password: str = Field(max_length=256)
    role: Role = "user"


class UserUpdateIn(BaseModel):
    display_name: str | None = Field(default=None, max_length=128)
    role: Role | None = None
    is_active: bool | None = None
    password: str | None = Field(default=None, max_length=256)


class FileOut(BaseModel):
    id: int
    display_name: str
    original_name: str
    size_bytes: int
    sheet_name: str
    sheet_names: list[str]
    header_row: int
    row_count: int
    skipped_rows: int
    warnings: list[str]
    columns: list[dict[str, Any]]
    config: dict[str, Any]
    uploaded_by: str | None
    uploaded_at: datetime
    can_edit: bool
    visibility: str
    shared_with: list[int]  # user ids; only filled in for people who can edit the file


class SharingIn(BaseModel):
    visibility: Literal["private", "everyone", "users"]
    user_ids: list[int] = Field(default_factory=list, max_length=1000)


class UserDirectoryOut(BaseModel):
    id: int
    username: str
    display_name: str


class FileUpdateIn(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=255)
    sheet_name: str | None = Field(default=None, max_length=128)


class ColumnEditIn(BaseModel):
    key: str
    role: str | None = None
    label: str | None = Field(default=None, max_length=120)


class FileSettingsIn(BaseModel):
    columns: list[ColumnEditIn] = []
    config: dict[str, Any] | None = None


class ScopeIn(BaseModel):
    file_ids: list[int] | None = Field(default=None, description="None = newest file")
    date_col: str | None = None
    date_from: date | None = None
    date_to: date | None = None
    q: str = Field(default="", max_length=5000, description="Several values: comma, space or new line")
    include: dict[str, list[str]] = Field(default_factory=dict, description="column key -> allowed values ('' = blank)")
    blanks: dict[str, Literal["blank", "filled"]] = Field(default_factory=dict)


class RowsIn(ScopeIn):
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=50, ge=1, le=500)
    sort: str | None = None
    order: Literal["asc", "desc"] = "asc"


class ExportIn(ScopeIn):
    format: Literal["xlsx", "csv"] = "xlsx"
