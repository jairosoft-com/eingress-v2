import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  Eye,
  EyeOff,
  Filter,
  Fingerprint,
  HardDrive,
  Monitor,
  Pencil,
  Power,
  Search,
  Trash2,
  TrendingUp,
  Users,
  UsersRound,
  X,
} from 'lucide-react';
import type { FormEvent, ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { API_BASE_URL, subscribeRealtimeMessages } from '../lib/api';
import { useAuth } from '../auth/useAuth';
import { formatWorkedMinutes } from '../lib/attendanceFormat';
import { formatDate, formatDateTime, formatTime } from '../lib/dateTimeFormat';
import { setSecuritySettings } from '../lib/securitySettingsStore';
import {
  DateTimeSettings,
  setDateTimeSettings,
  useDateTimeSettings,
} from '../lib/systemSettingsStore';

const WS_BASE_URL = API_BASE_URL.replace(/^http/, 'ws').replace(/\/api$/, '/ws');

const deviceRows = [
  ['DEV-001', 'Main Entrance', 'RFID Reader', 'Office', '192.168.1.10', 'Online', 'May 20'],
  ['DEV-002', 'HR Office Bio', 'Biometric', 'HR Office', '192.168.1.11', 'Online', 'May 20'],
  ['DEV-003', 'Production Door', 'RFID Reader', 'Production', '192.168.1.12', 'Offline', 'May 20'],
  ['DEV-004', 'Finance Bio', 'Biometric', 'Finance', '192.168.1.13', 'Online', 'May 20'],
  [
    'DEV-005',
    'Warehouse Reader',
    'RFID Reader',
    'Warehouse',
    '192.168.1.14',
    'Maintenance',
    'May 20',
  ],
  ['DEV-006', 'IT Room Bio', 'Biometric', 'IT Room', '192.168.1.15', 'Online', 'May 20'],
];

type EnrollmentRequest = {
  department: string;
  employee_id: string;
  email?: string | null;
  fingerprint_template?: string | null;
  full_name: string;
  id: number;
  phone?: string | null;
  rejection_reason?: string | null;
  rfid_uid: string | null;
  request_code: string;
  request_type: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  submitted_at: string;
};

type EnrollmentStatusFilter = EnrollmentRequest['status'] | 'All';

type AttendanceRecord = {
  attendance_date: string;
  check_in_at: string | null;
  check_out_at: string | null;
  department: string | null;
  employee_id: string;
  full_name: string;
  id: number;
  location: string | null;
  role: string | null;
  status: string;
  total_minutes?: number | null;
};

type AttendanceSummary = {
  absent: number;
  attended?: number;
  clocked_out?: number;
  late: number;
  present: number;
  total_records: number;
};
//change
type UserRecord = {
  created_at: string;
  department: string | null;
  email: string | null;
  employee_id: string;
  expiration_date?: string | null;
  fingerprint_id: string | null;
  first_name?: string | null;
  full_name: string;
  id: number;
  is_active: boolean;
  is_archived?: boolean;
  last_name?: string | null;
  phone: string | null;
  rfid_uid: string | null;
  role: string | null;
  updated_at: string;
};

type UserDisplayRow = {
  accessStatus: 'Active' | 'Disabled';
  accessTone: 'success' | 'danger';
  avatar: string;
  avatarTone: string;
  biometricStatus: 'Registered' | 'Missing';
  biometricTone: 'success' | 'danger';
  department: string;
  employeeId: string;
  expirationDate: string | null;
  id: number;
  name: string;
  online: boolean;
  rfidUid: string;
  role: string;
};

type AuditLogRecord = {
  action: string;
  admin_name: string | null;
  created_at: string;
  details: string | null;
  id: number | string;
  ip_address: string | null;
  module: string;
};

type AuditLogPagination = {
  page: number;
  pageSize: number;
  totalPages: number;
  totalRecords: number;
};

const AUDIT_LOGS_PAGE_SIZE = 10;

type SystemSettings = {
  admin_rfid_enabled: boolean;
  auto_deactivation_applicable_roles: string[];
  auto_deactivation_duration_days: number;
  auto_deactivation_enabled: boolean;
  auto_logout_enabled: boolean;
  database_status: string;
  date_format: string;
  first_day_of_week: string;
  idle_timeout_warning_minutes: number;
  keep_me_logged_in: boolean;
  last_backup_at: string | null;
  lockout_duration_minutes: number;
  lockout_enabled: boolean;
  max_failed_attempts: number;
  reset_failed_attempts_after_minutes: number;
  session_timeout_minutes: number;
  system_version: string;
  time_format: string;
  time_zone: string;
};

type AdminSettingsProfile = {
  email: string;
  name: string;
  rfidUid: string;
  role: string;
};

type Department = { id: string; name: string; is_active: boolean; user_count: number };
type DepartmentAction =
  | { kind: 'add'; name: string }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'status'; id: string; isActive: boolean; confirm: boolean };

type Role = {
  id: string;
  name: string;
  is_active: boolean;
  user_count: number;
  user_id_prefix: string | null;
};
type RoleAction =
  | { kind: 'add'; name: string; userIdPrefix: string }
  | { kind: 'rename'; id: string; name: string; userIdPrefix: string }
  | { kind: 'status'; id: string; isActive: boolean; confirm: boolean };

function isAdminSettingsProfile(value: unknown): value is AdminSettingsProfile {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const candidate = value as Partial<AdminSettingsProfile>;
  return (
    typeof candidate.email === 'string' &&
    typeof candidate.name === 'string' &&
    typeof candidate.rfidUid === 'string' &&
    typeof candidate.role === 'string'
  );
}

const LIFECYCLE_ROLE_OPTIONS = ['Student', 'Intern', 'Staff'];

const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  admin_rfid_enabled: true,
  auto_deactivation_applicable_roles: ['Student', 'Intern', 'Staff'],
  auto_deactivation_duration_days: 7,
  auto_deactivation_enabled: false,
  auto_logout_enabled: true,
  database_status: 'Disconnected',
  date_format: 'MM/DD/YYYY',
  first_day_of_week: 'Monday',
  idle_timeout_warning_minutes: 5,
  keep_me_logged_in: false,
  last_backup_at: null,
  lockout_duration_minutes: 30,
  lockout_enabled: false,
  max_failed_attempts: 5,
  reset_failed_attempts_after_minutes: 15,
  session_timeout_minutes: 30,
  system_version: 'v2.1.0',
  time_format: '12-Hour (hh:mm AM/PM)',
  time_zone: '(UTC+08:00) Asia/Manila',
};

const DATE_FORMAT_OPTIONS = ['MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD'];

const TIME_FORMAT_OPTIONS = ['12-Hour (hh:mm AM/PM)', '24-Hour (HH:mm)'];

const FIRST_DAY_OF_WEEK_OPTIONS = ['Monday', 'Sunday'];

const TIME_ZONE_OPTIONS = [
  '(UTC-08:00) America/Los_Angeles',
  '(UTC-05:00) America/New_York',
  '(UTC+00:00) UTC',
  '(UTC+00:00) Europe/London',
  '(UTC+08:00) Asia/Manila',
  '(UTC+08:00) Asia/Singapore',
  '(UTC+08:00) Asia/Hong_Kong',
  '(UTC+08:00) Asia/Shanghai',
  '(UTC+09:00) Asia/Tokyo',
  '(UTC+10:00) Australia/Sydney',
];

function withCurrentOption(options: string[], current: string): string[] {
  return options.includes(current) ? options : [current, ...options];
}

type UserEditForm = {
  firstName: string;
  lastName: string;
  rfidUid: string;
  department: string;
  role: string;
  email: string;
  phone: string;
  fingerprintId: string;
};

type UserFormFieldErrors = {
  department?: string;
  role?: string;
  firstName?: string;
  lastName?: string;
};

function stripNonLetters(value: string) {
  return value.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ '’-]/g, '');
}

function validateNamePart(label: string, value: string): string | undefined {
  if (!value.trim()) return `${label} is required.`;
  if (!/^[A-Za-zÀ-ÖØ-öø-ÿ]+(?:[ '’-][A-Za-zÀ-ÖØ-öø-ÿ]+)*$/.test(value.trim()))
    return `Enter a valid ${label.toLowerCase()}.`;
  return undefined;
}

function toEditablePhPhone(rawPhone: string | null | undefined): string {
  const digits = String(rawPhone ?? '')
    .trim()
    .replace(/\D/g, '');

  if (!digits) {
    return '';
  }

  if (digits.startsWith('63') && digits.length === 12) {
    return digits.slice(2);
  }

  if (digits.startsWith('09') && digits.length === 11) {
    return digits.slice(1);
  }

  if (digits.startsWith('9') && digits.length === 10) {
    return digits;
  }

  return digits.slice(0, 10);
}

type CreateUserForm = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  department: string;
  role: string;
  rfidUid: string;
  fingerprintId: string;
};

type CreateUserErrors = {
  email?: string;
  phone?: string;
};

type KioskInput = {
  nonce?: number;
  rfidUid?: string;
};

type RfidRealtimeMessage = {
  payload?: {
    rfidUid?: string;
  };
  type?: string;
};

function isEnrollmentRequest(value: unknown): value is EnrollmentRequest {
  return typeof value === 'object' && value !== null && 'id' in value && 'status' in value;
}

function PageHeader({ description, title }: { description: string; title: string }) {
  return (
    <header className="module-header">
      <h1>{title}</h1>
      <p>{description}</p>
    </header>
  );
}

function EnrollmentFilterRow({
  endDateFilter,
  departmentFilter,
  departments,
  nameFilter,
  onClear,
  onEndDateChange,
  onDepartmentChange,
  onNameChange,
  onStartDateChange,
  onStatusChange,
  startDateFilter,
  statusFilter,
}: {
  endDateFilter: string;
  departmentFilter: string;
  departments: string[];
  nameFilter: string;
  onClear: () => void;
  onEndDateChange: (value: string) => void;
  onDepartmentChange: (value: string) => void;
  onNameChange: (value: string) => void;
  onStartDateChange: (value: string) => void;
  onStatusChange: (value: EnrollmentStatusFilter) => void;
  startDateFilter: string;
  statusFilter: EnrollmentStatusFilter;
}) {
  return (
    <div className="enrollment-search-row">
      <input
        aria-label="Filter start date"
        max={endDateFilter || undefined}
        onChange={(event) => onStartDateChange(event.target.value)}
        type="date"
        value={startDateFilter}
      />
      <input
        aria-label="Filter end date"
        min={startDateFilter || undefined}
        onChange={(event) => onEndDateChange(event.target.value)}
        type="date"
        value={endDateFilter}
      />
      <select
        aria-label="Filter by department"
        onChange={(event) => onDepartmentChange(event.target.value)}
        value={departmentFilter}
      >
        <option value="All">All Departments</option>
        {departments.map((department) => (
          <option key={department} value={department}>
            {department}
          </option>
        ))}
      </select>
      <select
        aria-label="Filter by status"
        onChange={(event) => onStatusChange(event.target.value as EnrollmentStatusFilter)}
        value={statusFilter}
      >
        <option value="All">All Status</option>
        <option value="Pending">Pending</option>
        <option value="Approved">Approved</option>
        <option value="Rejected">Rejected</option>
      </select>
      <input
        aria-label="Search by name or ID"
        onChange={(event) =>
          onNameChange(event.target.value.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ0-9 ]/g, ''))
        }
        placeholder="Search by name or ID..."
        type="search"
        value={nameFilter}
      />
      <button className="filter-button" onClick={onClear} type="button">
        Clear
      </button>
    </div>
  );
}

function ModuleTable({
  actionRenderer,
  actionsWidth = 182,
  columns,
  emptyMessage = 'No records found.',
  errorMessage,
  isLoading = false,
  onPageChange,
  pagination,
  rows,
  title,
  withActions = false,
}: {
  actionRenderer?: (rowIndex: number) => ReactNode;
  actionsWidth?: number;
  columns: string[];
  emptyMessage?: string;
  errorMessage?: string;
  isLoading?: boolean;
  onPageChange?: (page: number) => void;
  pagination?: { page: number; pageSize: number; totalPages: number; totalRecords: number };
  rows: string[][];
  title: string;
  withActions?: boolean;
}) {
  const fillerRowCount =
    pagination && rows.length > 0 && rows.length < pagination.pageSize
      ? pagination.pageSize - rows.length
      : 0;

  const tableMinWidth = Math.max(900, columns.length * 130 + (withActions ? actionsWidth : 0));

  return (
    <section className="module-panel" aria-labelledby={`${title.replaceAll(' ', '-')}-title`}>
      <h2 id={`${title.replaceAll(' ', '-')}-title`}>{title}</h2>
      <div className="module-table-wrap">
        <table
          className={withActions ? 'module-table has-actions' : 'module-table'}
          style={{ minWidth: tableMinWidth }}
        >
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column}>{column}</th>
              ))}
              {withActions ? <th style={{ width: actionsWidth }}>Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td
                  className="module-table-message"
                  colSpan={columns.length + (withActions ? 1 : 0)}
                >
                  Loading {title.toLowerCase()}...
                </td>
              </tr>
            ) : errorMessage ? (
              <tr>
                <td
                  className="module-table-message error"
                  colSpan={columns.length + (withActions ? 1 : 0)}
                >
                  {errorMessage}
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td
                  className="module-table-message"
                  colSpan={columns.length + (withActions ? 1 : 0)}
                >
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              rows.map((row, rowIndex) => (
                <tr key={row.join('-')}>
                  {row.map((cell, index) => (
                    <td key={`${cell}-${index}`}>
                      {isStatusColumn(columns[index]) ? (
                        <span className={`module-status ${statusTone(cell)}`}>{cell}</span>
                      ) : index === 1 ? (
                        <strong className="module-cell-text">{cell}</strong>
                      ) : (
                        <span className="module-cell-text">{cell}</span>
                      )}
                    </td>
                  ))}
                  {withActions ? (
                    <td style={{ width: actionsWidth }}>
                      {actionRenderer ? (
                        actionRenderer(rowIndex)
                      ) : (
                        <span className="table-actions">
                          <button
                            className="tiny-action approve"
                            type="button"
                            aria-label="Approve"
                          >
                            <Check size={14} />
                          </button>
                          <button className="tiny-action reject" type="button" aria-label="Reject">
                            <X size={14} />
                          </button>
                          <button className="tiny-view" type="button">
                            View
                          </button>
                        </span>
                      )}
                    </td>
                  ) : null}
                </tr>
              ))
            )}
            {Array.from({ length: fillerRowCount }, (_, fillerIndex) => (
              <tr
                key={`filler-${fillerIndex}`}
                className="module-table-filler-row"
                aria-hidden="true"
              >
                {Array.from({ length: columns.length + (withActions ? 1 : 0) }, (_, cellIndex) => (
                  <td key={cellIndex}>&nbsp;</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pagination && onPageChange ? (
        <ModuleTablePagination pagination={pagination} onPageChange={onPageChange} />
      ) : (
        <div className="module-pagination">
          <span>Showing 1 to {rows.length} entries</span>
          <span>
            <button className="active">1</button>
            <button>2</button>
            <button>3</button>
            <button>&gt;</button>
          </span>
        </div>
      )}
    </section>
  );
}

function ModuleTablePagination({
  onPageChange,
  pagination,
}: {
  onPageChange: (page: number) => void;
  pagination: { page: number; totalPages: number; totalRecords: number };
}) {
  const { page, totalPages, totalRecords } = pagination;
  const pageSize = totalRecords > 0 && totalPages > 0 ? Math.ceil(totalRecords / totalPages) : 0;
  const rangeStart = totalRecords === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(page * pageSize, totalRecords);

  const pageNumbers: number[] = [];
  const windowStart = Math.max(1, Math.min(page - 1, totalPages - 2));
  const windowEnd = Math.min(totalPages, windowStart + 2);
  for (let pageNumber = windowStart; pageNumber <= windowEnd; pageNumber += 1) {
    pageNumbers.push(pageNumber);
  }

  return (
    <div className="module-pagination">
      <span>
        Showing {rangeStart} to {rangeEnd} of {totalRecords} entries
      </span>
      <span>
        <button
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          type="button"
          aria-label="Previous page"
        >
          &lt;
        </button>
        {pageNumbers.map((pageNumber) => (
          <button
            key={pageNumber}
            className={pageNumber === page ? 'active' : ''}
            onClick={() => onPageChange(pageNumber)}
            type="button"
          >
            {pageNumber}
          </button>
        ))}
        <button
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          type="button"
          aria-label="Next page"
        >
          &gt;
        </button>
      </span>
    </div>
  );
}

function isStatusColumn(column: string) {
  return column === 'Status';
}

function statusTone(status: string) {
  if (status === 'Present' || status === 'Online' || status === 'Approved') {
    return 'success';
  }

  if (status === 'Late' || status === 'Pending' || status === 'Maintenance') {
    return 'warning';
  }

  if (status === 'Clocked Out') {
    return 'neutral';
  }

  return 'danger';
}

function formatSubmittedDate(value: string, settings: DateTimeSettings) {
  return formatDate(value, settings);
}

function formatExpiryCountdown(
  expirationDate: string,
  now: number,
): { isExpired: boolean; label: string } {
  const remainingMs = new Date(expirationDate).getTime() - now;

  if (Number.isNaN(remainingMs) || remainingMs <= 0) {
    return { isExpired: true, label: 'Expired' };
  }

  const days = Math.floor(remainingMs / 86_400_000);
  const hours = Math.floor((remainingMs % 86_400_000) / 3_600_000);
  const minutes = Math.floor((remainingMs % 3_600_000) / 60_000);

  if (days > 0) {
    return { isExpired: false, label: `${days}d ${hours}h` };
  }

  if (hours > 0) {
    return { isExpired: false, label: `${hours}h ${minutes}m` };
  }

  return { isExpired: false, label: `${minutes}m` };
}

function formatClockTime(value: string | null, settings: DateTimeSettings) {
  if (!value) {
    return '-';
  }

  return formatTime(value, settings) || '-';
}

function toDateInputValue(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return date.toISOString().slice(0, 10);
}

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);

  if (parts.length === 0) {
    return '--';
  }

  return parts
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
}

function getAvatarTone(index: number) {
  const tones = ['violet', 'lavender', 'sky', 'mint', 'gold', 'rose', 'teal'];
  return tones[index % tones.length];
}

function maskRfid(value: string) {
  if (!value || value === '-') {
    return '-';
  }

  return '••••••••';
}

function compareUsersBySurname(userA: UserRecord, userB: UserRecord) {
  const hasNameA = Boolean(userA.last_name && userA.first_name);
  const hasNameB = Boolean(userB.last_name && userB.first_name);

  if (hasNameA !== hasNameB) {
    return hasNameA ? -1 : 1;
  }

  const options = { sensitivity: 'base' } as const;

  return (
    (userA.last_name ?? '').localeCompare(userB.last_name ?? '', undefined, options) ||
    (userA.first_name ?? '').localeCompare(userB.first_name ?? '', undefined, options) ||
    userA.employee_id.localeCompare(userB.employee_id, undefined, options)
  );
}

function toUserDisplayRow(user: UserRecord, index: number): UserDisplayRow {
  const hasBiometric = Boolean(user.fingerprint_id);
  const isStudent = (user.role || '').trim().toLowerCase() === 'student';
  const expirationDate = isStudent ? (user.expiration_date ?? null) : null;

  return {
    accessStatus: user.is_active ? 'Active' : 'Disabled',
    accessTone: user.is_active ? 'success' : 'danger',
    avatar: getInitials(user.full_name),
    avatarTone: getAvatarTone(index),
    biometricStatus: hasBiometric ? 'Registered' : 'Missing',
    biometricTone: hasBiometric ? 'success' : 'danger',
    department: user.department || '-',
    employeeId: user.employee_id,
    expirationDate,
    id: user.id,
    name:
      user.last_name && user.first_name ? `${user.last_name}, ${user.first_name}` : user.full_name,
    online: user.is_active,
    rfidUid: user.rfid_uid || '-',
    role: user.role || 'Employee',
  };
}

function MetricCards({
  cards,
}: {
  cards: Array<{ Icon: typeof UsersRound; label: string; tone: string; value: string }>;
}) {
  return (
    <div className="module-stats-grid">
      {cards.map(({ Icon, label, tone, value }) => (
        <article className="module-stat-card" key={label}>
          <span className={`stat-icon ${tone}`}>
            <Icon size={30} />
          </span>
          <div>
            <span>{label}</span>
            <strong>{value}</strong>
            <small>vs yesterday</small>
          </div>
          <em>+ 12.5%</em>
        </article>
      ))}
    </div>
  );
}

const USER_MANAGEMENT_PAGE_SIZE = 10;

function attendanceStatusIcon(status: string) {
  if (status === 'Registered') {
    return <Fingerprint size={14} />;
  }

  if (status === 'Active') {
    return <CheckCircle2 size={14} />;
  }

  if (status === 'Pending' || status === 'Restricted') {
    return <Clock3 size={14} />;
  }

  return <AlertTriangle size={14} />;
}

export function UserManagementPage() {
  const { session } = useAuth();
  const dateTimeSettings = useDateTimeSettings();
  const [now, setNow] = useState(() => Date.now());
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [departments, setDepartments] = useState<
    { id: number; name: string; is_active: boolean }[]
  >([]);
  const [roles, setRoles] = useState<{ id: number; name: string; is_active: boolean }[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState(true);
  const [usersErrorMessage, setUsersErrorMessage] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('All Roles');
  const [statusFilter, setStatusFilter] = useState('All Status');
  const [currentPage, setCurrentPage] = useState(1);
  const [updatingUserId, setUpdatingUserId] = useState<number | null>(null);
  const [editingUser, setEditingUser] = useState<UserRecord | null>(null);
  const [editForm, setEditForm] = useState<UserEditForm>({
    firstName: '',
    lastName: '',
    rfidUid: '',
    department: '',
    role: '',
    email: '',
    phone: '',
    fingerprintId: '',
  });
  const [editFormError, setEditFormError] = useState('');
  const [editFieldErrors, setEditFieldErrors] = useState<UserFormFieldErrors>({});
  const [editErrors, setEditErrors] = useState<CreateUserErrors>({});
  const [isCreateUserOpen, setIsCreateUserOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateUserForm>({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    department: '',
    role: '',
    rfidUid: '',
    fingerprintId: '',
  });
  const [createFormError, setCreateFormError] = useState('');
  const [nextUserIdPreview, setNextUserIdPreview] = useState<{
    role: string;
    userId: string;
  } | null>(null);
  const [editUserIdPreview, setEditUserIdPreview] = useState<{
    role: string;
    userId: string;
    prefix: string;
  } | null>(null);
  const [createFieldErrors, setCreateFieldErrors] = useState<UserFormFieldErrors>({});
  const [createErrors, setCreateErrors] = useState<CreateUserErrors>({});
  const [isCreatingUser, setIsCreatingUser] = useState(false);
  const [isRfidScannerOpen, setIsRfidScannerOpen] = useState(false);
  const [isFingerprintScannerOpen, setIsFingerprintScannerOpen] = useState(false);
  const [rfidScanInput, setRfidScanInput] = useState('');
  const [fingerprintScanInput, setFingerprintScanInput] = useState('');
  const [rfidScanBaselineNonce, setRfidScanBaselineNonce] = useState(0);
  const [visibleRfidUserIds, setVisibleRfidUserIds] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    const intervalId = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function loadUsers() {
      if (!session?.accessToken) {
        setUsersErrorMessage('Please sign in again to view users.');
        setIsLoadingUsers(false);
        return;
      }

      try {
        setIsLoadingUsers(true);
        setUsersErrorMessage('');

        const response = await fetch(`${API_BASE_URL}/users`, {
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
          },
          signal: controller.signal,
        });

        const data = (await response.json().catch(() => null)) as
          | UserRecord[]
          | { error?: string }
          | null;

        if (!response.ok || !Array.isArray(data)) {
          throw new Error(
            !Array.isArray(data) && data?.error ? data.error : 'Unable to load users.',
          );
        }

        setUsers(data);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return;
        }

        setUsersErrorMessage(error instanceof Error ? error.message : 'Unable to load users.');
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingUsers(false);
        }
      }
    }

    void loadUsers();

    return () => {
      controller.abort();
    };
  }, [session?.accessToken]);

  const refreshOrganizationOptions = useCallback(async () => {
    try {
      const headers = session?.accessToken
        ? { Authorization: `Bearer ${session.accessToken}` }
        : undefined;

      const [deptRes, rolesRes] = await Promise.all([
        fetch(`${API_BASE_URL}/departments`, { headers }),
        fetch(`${API_BASE_URL}/roles`, { headers }),
      ]);

      if (deptRes.ok) {
        const deptData = (await deptRes.json().catch(() => null)) as
          | { id: number; name: string; is_active: boolean }[]
          | null;
        if (Array.isArray(deptData)) {
          setDepartments(deptData);
        }
      } else {
        const activeDeptRes = await fetch(`${API_BASE_URL}/departments/active`);
        if (activeDeptRes.ok) {
          const activeDeptData = (await activeDeptRes.json().catch(() => null)) as
            | { id: number; name: string }[]
            | null;
          if (Array.isArray(activeDeptData)) {
            setDepartments(
              activeDeptData.map((d) => ({ id: d.id, name: d.name, is_active: true })),
            );
          }
        }
      }

      if (rolesRes.ok) {
        const rolesData = (await rolesRes.json().catch(() => null)) as
          | { id: number; name: string; is_active: boolean }[]
          | null;
        if (Array.isArray(rolesData)) {
          setRoles(rolesData);
        }
      } else {
        const activeRolesRes = await fetch(`${API_BASE_URL}/roles/active`);
        if (activeRolesRes.ok) {
          const activeRolesData = (await activeRolesRes.json().catch(() => null)) as
            | { id: number; name: string }[]
            | null;
          if (Array.isArray(activeRolesData)) {
            setRoles(activeRolesData.map((r) => ({ id: r.id, name: r.name, is_active: true })));
          }
        }
      }
    } catch {
      // Leave existing options if fetch fails
    }
  }, [session]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadOrgOptions() {
      try {
        const headers = session?.accessToken
          ? { Authorization: `Bearer ${session.accessToken}` }
          : undefined;

        const [deptRes, rolesRes] = await Promise.all([
          fetch(`${API_BASE_URL}/departments`, { headers, signal: controller.signal }),
          fetch(`${API_BASE_URL}/roles`, { headers, signal: controller.signal }),
        ]);

        if (deptRes.ok) {
          const deptData = (await deptRes.json().catch(() => null)) as
            | { id: number; name: string; is_active: boolean }[]
            | null;
          if (Array.isArray(deptData)) {
            setDepartments(deptData);
          }
        } else {
          const activeDeptRes = await fetch(`${API_BASE_URL}/departments/active`, {
            signal: controller.signal,
          });
          if (activeDeptRes.ok) {
            const activeDeptData = (await activeDeptRes.json().catch(() => null)) as
              | { id: number; name: string }[]
              | null;
            if (Array.isArray(activeDeptData)) {
              setDepartments(
                activeDeptData.map((d) => ({ id: d.id, name: d.name, is_active: true })),
              );
            }
          }
        }

        if (rolesRes.ok) {
          const rolesData = (await rolesRes.json().catch(() => null)) as
            | { id: number; name: string; is_active: boolean }[]
            | null;
          if (Array.isArray(rolesData)) {
            setRoles(rolesData);
          }
        } else {
          const activeRolesRes = await fetch(`${API_BASE_URL}/roles/active`, {
            signal: controller.signal,
          });
          if (activeRolesRes.ok) {
            const activeRolesData = (await activeRolesRes.json().catch(() => null)) as
              | { id: number; name: string }[]
              | null;
            if (Array.isArray(activeRolesData)) {
              setRoles(activeRolesData.map((r) => ({ id: r.id, name: r.name, is_active: true })));
            }
          }
        }
      } catch {
        // Leave existing options if fetch fails
      }
    }

    void loadOrgOptions();

    return () => {
      controller.abort();
    };
  }, [session?.accessToken]);

  useEffect(() => {
    function handleOrgUpdate() {
      void refreshOrganizationOptions();
    }

    window.addEventListener('roles:changed', handleOrgUpdate);
    window.addEventListener('departments:changed', handleOrgUpdate);

    return () => {
      window.removeEventListener('roles:changed', handleOrgUpdate);
      window.removeEventListener('departments:changed', handleOrgUpdate);
    };
  }, [refreshOrganizationOptions]);

  useEffect(() => {
    if (!isRfidScannerOpen) {
      return;
    }

    let isCancelled = false;

    async function readKioskInput() {
      try {
        const response = await fetch(`/kiosk-input.json?t=${Date.now()}`, { cache: 'no-store' });
        const input = (await response.json().catch(() => null)) as KioskInput | null;
        const rfidUid = input?.rfidUid?.trim();
        const nonce = Number(input?.nonce ?? 0);

        if (!isCancelled && rfidUid && nonce > rfidScanBaselineNonce) {
          if (editingUser) {
            setEditForm((currentForm) => ({ ...currentForm, rfidUid }));
          } else if (isCreateUserOpen) {
            setCreateForm((currentForm) => ({ ...currentForm, rfidUid }));
          }
          setRfidScanInput('');
          setIsRfidScannerOpen(false);
        }
      } catch {
        // The scanner bridge may be unavailable while no hardware tap is present.
      }
    }

    const intervalId = window.setInterval(() => {
      void readKioskInput();
    }, 650);

    void readKioskInput();

    return () => {
      isCancelled = true;
      window.clearInterval(intervalId);
    };
  }, [editingUser, isCreateUserOpen, isRfidScannerOpen, rfidScanBaselineNonce]);

  useEffect(() => {
    if (!isRfidScannerOpen) {
      return;
    }

    let socket: WebSocket | null = null;
    let shouldReconnect = true;
    let reconnectTimeoutId: number | null = null;

    function captureRfidUid(rfidUid: string) {
      if (editingUser) {
        setEditForm((currentForm) => ({ ...currentForm, rfidUid }));
      } else if (isCreateUserOpen) {
        setCreateForm((currentForm) => ({ ...currentForm, rfidUid }));
      }
      setRfidScanInput('');
      setIsRfidScannerOpen(false);
    }

    function connectRealtimeSocket() {
      socket = new WebSocket(WS_BASE_URL);

      socket.addEventListener('message', (event) => {
        try {
          const message = JSON.parse(event.data as string) as RfidRealtimeMessage;
          const rfidUid = message.payload?.rfidUid?.trim();

          if (
            (message.type === 'rfid:scanned' || message.type === 'enrollment:rfid-captured') &&
            rfidUid
          ) {
            captureRfidUid(rfidUid);
          }
        } catch {
          // Ignore realtime messages that are not RFID scan payloads.
        }
      });

      socket.addEventListener('close', () => {
        if (!shouldReconnect) {
          return;
        }

        reconnectTimeoutId = window.setTimeout(connectRealtimeSocket, 1200);
      });
    }

    connectRealtimeSocket();

    return () => {
      shouldReconnect = false;

      if (reconnectTimeoutId) {
        window.clearTimeout(reconnectTimeoutId);
      }

      socket?.close();
    };
  }, [isRfidScannerOpen, editingUser, isCreateUserOpen]);

  async function updateUserStatus(id: number, isActive: boolean) {
    if (!session?.accessToken) {
      setUsersErrorMessage('Please sign in again to update users.');
      return;
    }

    try {
      setUpdatingUserId(id);
      setUsersErrorMessage('');

      const response = await fetch(`${API_BASE_URL}/users/${id}/status`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ isActive }),
      });

      const data = (await response.json().catch(() => null)) as
        | UserRecord
        | { error?: string }
        | null;

      if (!response.ok || !('id' in (data ?? {}))) {
        throw new Error(
          data && typeof data === 'object' && 'error' in data
            ? data.error
            : 'Unable to update user.',
        );
      }

      setUsers((currentUsers) =>
        currentUsers.map((user) =>
          user.id === id ? { ...user, is_active: isActive, is_archived: false } : user,
        ),
      );
      window.dispatchEvent(new CustomEvent('users:changed'));
      window.dispatchEvent(new CustomEvent('roles:changed'));
      window.alert(isActive ? 'User reactivated successfully.' : 'User deactivated successfully.');
    } catch (error) {
      setUsersErrorMessage(error instanceof Error ? error.message : 'Unable to update user.');
    } finally {
      setUpdatingUserId(null);
    }
  }

  async function deleteUser(id: number) {
    if (!session?.accessToken) {
      setUsersErrorMessage('Please sign in again to delete users.');
      return;
    }

    const user = users.find((currentUser) => currentUser.id === id);
    const userLabel = user ? `${user.full_name} (${user.employee_id})` : 'this user';

    if (
      !window.confirm(
        `Permanently delete ${userLabel}? This also permanently deletes their attendance records, while access logs will be retained without the user association. This action cannot be undone.`,
      )
    ) {
      return;
    }

    try {
      setUpdatingUserId(id);
      setUsersErrorMessage('');

      const response = await fetch(`${API_BASE_URL}/users/${id}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      const data = (await response.json().catch(() => null)) as {
        error?: string;
        message?: string;
      } | null;

      if (!response.ok) {
        throw new Error(
          data && typeof data === 'object' && 'error' in data
            ? data.error
            : 'Unable to delete user.',
        );
      }

      setUsers((currentUsers) => currentUsers.filter((currentUser) => currentUser.id !== id));
      window.dispatchEvent(new CustomEvent('users:changed'));
      window.dispatchEvent(new CustomEvent('roles:changed'));
      window.alert('User has been deleted successfully.');
    } catch (error) {
      setUsersErrorMessage(error instanceof Error ? error.message : 'Unable to delete user.');
    } finally {
      setUpdatingUserId(null);
    }
  }

  function openUserEditor(userId: number) {
    const user = users.find((currentUser) => currentUser.id === userId);

    if (!user) {
      return;
    }

    void refreshOrganizationOptions();
    setEditingUser(user);
    setEditForm({
      firstName: user.first_name || '',
      lastName: user.last_name || '',
      rfidUid: user.rfid_uid || '',
      department: user.department || '',
      role: user.role || '',
      email: user.email || '',
      phone: toEditablePhPhone(user.phone),
      fingerprintId: user.fingerprint_id || '',
    });
    setEditFormError('');
    setEditFieldErrors({});
    setEditErrors({});
    setEditUserIdPreview(null);
    setIsRfidScannerOpen(false);
    setIsFingerprintScannerOpen(false);
    setUsersErrorMessage('');
  }

  function closeUserEditor() {
    if (updatingUserId !== null) {
      return;
    }

    setEditingUser(null);
    setEditFormError('');
    setEditErrors({});
    setRfidScanInput('');
    setIsRfidScannerOpen(false);
    setIsFingerprintScannerOpen(false);
  }

  function captureTypedRfid() {
    const rfidUid = rfidScanInput.trim();

    if (!rfidUid) {
      return;
    }

    if (editingUser) {
      setEditForm((currentForm) => ({ ...currentForm, rfidUid }));
    } else if (isCreateUserOpen) {
      setCreateForm((currentForm) => ({ ...currentForm, rfidUid }));
    }

    setRfidScanInput('');
    setIsRfidScannerOpen(false);
  }

  async function openRfidScanner() {
    try {
      const response = await fetch(`/kiosk-input.json?t=${Date.now()}`, { cache: 'no-store' });
      const input = (await response.json().catch(() => null)) as KioskInput | null;

      setRfidScanBaselineNonce(Number(input?.nonce ?? 0));
    } catch {
      setRfidScanBaselineNonce(Date.now());
    }

    setIsRfidScannerOpen(true);
    setIsFingerprintScannerOpen(false);
    setRfidScanInput('');
  }

  function openFingerprintScanner() {
    setIsRfidScannerOpen(false);
    setIsFingerprintScannerOpen(true);
    setFingerprintScanInput('');
  }

  function captureTypedFingerprint() {
    const fingerprintId = fingerprintScanInput.trim();

    if (!fingerprintId) {
      return;
    }

    if (editingUser) {
      setEditForm((currentForm) => ({ ...currentForm, fingerprintId }));
    } else if (isCreateUserOpen) {
      setCreateForm((currentForm) => ({ ...currentForm, fingerprintId }));
    }

    setFingerprintScanInput('');
    setIsFingerprintScannerOpen(false);
  }

  async function submitEditUserDetails() {
    if (!editingUser) {
      return;
    }

    if (!session?.accessToken) {
      setEditFormError('Please sign in again to update users.');
      return;
    }

    const firstName = editForm.firstName.trim();
    const lastName = editForm.lastName.trim();
    const rfidUid = editForm.rfidUid.trim();
    const department = editForm.department.trim();
    const role = editForm.role.trim();
    const email = editForm.email.trim();
    const phone = editForm.phone.trim();
    const fingerprintId = editForm.fingerprintId.trim();

    const fieldErrors: UserFormFieldErrors = {
      firstName: validateNamePart('First name', firstName),
      lastName: validateNamePart('Last name', lastName),
    };
    const emailError = validateCreateUserField('email', email);
    const phoneError = validateCreateUserField('phone', phone);

    if (!role) {
      fieldErrors.role = 'Role is required.';
    } else if (role !== (editingUser.role || '').trim() && !activeRoles.includes(role)) {
      fieldErrors.role = 'Selected role is inactive or unavailable.';
    }

    if (
      department &&
      department !== (editingUser.department || '').trim() &&
      !activeDepartments.includes(department)
    ) {
      fieldErrors.department = 'Selected department is inactive or unavailable.';
    }

    setEditFieldErrors(fieldErrors);
    setEditErrors({ email: emailError, phone: phoneError });

    if (
      fieldErrors.firstName ||
      fieldErrors.lastName ||
      fieldErrors.role ||
      fieldErrors.department ||
      emailError ||
      phoneError
    ) {
      setEditFormError('');
      return;
    }

    try {
      setUpdatingUserId(editingUser.id);
      setEditFormError('');
      setEditFieldErrors({});
      setEditErrors({});
      setUsersErrorMessage('');

      const response = await fetch(`${API_BASE_URL}/users/${editingUser.id}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          firstName,
          lastName,
          department: department || null,
          role,
          email,
          phone: phone ? `+63${phone}` : '',
          rfidUid: rfidUid || null,
          fingerprintId: fingerprintId || null,
        }),
      });

      const data = (await response.json().catch(() => null)) as
        | UserRecord
        | { error?: string; errors?: UserFormFieldErrors & CreateUserErrors; field?: string }
        | null;

      if (
        !response.ok &&
        data &&
        'field' in data &&
        (data.field === 'phone' || data.field === 'email')
      ) {
        setEditErrors((prev) => ({
          ...prev,
          [data.field as keyof CreateUserErrors]:
            data.error ||
            (data.field === 'phone'
              ? 'Enter a valid 10-digit mobile number starting with 9.'
              : 'Enter a valid email address.'),
        }));
        return;
      }

      if (
        !response.ok &&
        data &&
        'errors' in data &&
        (data.errors?.firstName ||
          data.errors?.lastName ||
          data.errors?.department ||
          data.errors?.role ||
          data.errors?.email ||
          data.errors?.phone)
      ) {
        setEditFieldErrors(data.errors);
        setEditErrors({
          email: data.errors.email,
          phone: data.errors.phone,
        });
        return;
      }

      if (!response.ok || !('id' in (data ?? {}))) {
        throw new Error(
          data && typeof data === 'object' && 'error' in data
            ? data.error
            : 'Unable to save user details.',
        );
      }

      const savedUser = data as UserRecord;

      setUsers((currentUsers) =>
        currentUsers.map((user) => (user.id === editingUser.id ? savedUser : user)),
      );
      setEditingUser(null);
      setEditErrors({});
      window.dispatchEvent(new CustomEvent('users:changed'));
      window.dispatchEvent(new CustomEvent('roles:changed'));
      window.alert(
        savedUser.employee_id !== editingUser.employee_id
          ? `User details saved successfully. User ID is now ${savedUser.employee_id}.`
          : 'User details saved successfully.',
      );
    } catch (error) {
      setEditFormError(error instanceof Error ? error.message : 'Unable to save user details.');
    } finally {
      setUpdatingUserId(null);
    }
  }

  useEffect(() => {
    if (
      !editingUser ||
      !editForm.role ||
      editForm.role === (editingUser.role || '').trim() ||
      !session?.accessToken
    ) {
      return;
    }

    const controller = new AbortController();
    const role = editForm.role;

    void fetch(`${API_BASE_URL}/users/next-id?role=${encodeURIComponent(role)}`, {
      headers: { Authorization: `Bearer ${session.accessToken}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as {
          error?: string;
          prefix?: string;
          userId?: string;
        } | null;

        if (response.ok && data?.userId && data.prefix) {
          setEditUserIdPreview({ role, userId: data.userId, prefix: data.prefix });
          setEditFieldErrors((currentErrors) => ({ ...currentErrors, role: undefined }));
        } else {
          setEditUserIdPreview(null);
          setEditFieldErrors((currentErrors) => ({
            ...currentErrors,
            role: data?.error ?? 'Unable to generate a User ID for this role.',
          }));
        }
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;

        setEditUserIdPreview(null);
      });

    return () => controller.abort();
  }, [editingUser, editForm.role, session?.accessToken]);

  useEffect(() => {
    if (!isCreateUserOpen || !createForm.role || !session?.accessToken) {
      return;
    }

    const controller = new AbortController();
    const role = createForm.role;

    void fetch(`${API_BASE_URL}/users/next-id?role=${encodeURIComponent(role)}`, {
      headers: { Authorization: `Bearer ${session.accessToken}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as {
          error?: string;
          userId?: string;
        } | null;

        if (response.ok && data?.userId) {
          setNextUserIdPreview({ role, userId: data.userId });
          setCreateFieldErrors((currentErrors) => ({ ...currentErrors, role: undefined }));
        } else {
          setNextUserIdPreview(null);
          setCreateFieldErrors((currentErrors) => ({
            ...currentErrors,
            role: data?.error ?? 'Unable to generate a User ID for this role.',
          }));
        }
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;

        setNextUserIdPreview(null);
      });

    return () => controller.abort();
  }, [isCreateUserOpen, createForm.role, session?.accessToken]);

  async function submitCreateUserDetails() {
    if (!session?.accessToken) {
      setCreateFormError('Please sign in again to create users.');
      return;
    }

    const firstName = createForm.firstName.trim();
    const lastName = createForm.lastName.trim();
    const email = createForm.email.trim();
    const phone = createForm.phone.trim();
    const department = createForm.department.trim();
    const role = createForm.role.trim();
    const rfidUid = createForm.rfidUid.trim();
    const fingerprintId = createForm.fingerprintId.trim();

    const fieldErrors: UserFormFieldErrors = {
      firstName: validateNamePart('First name', firstName),
      lastName: validateNamePart('Last name', lastName),
    };
    const formErrors: CreateUserErrors = {
      email: validateCreateUserField('email', email),
      phone: validateCreateUserField('phone', phone),
    };

    if (!role) {
      fieldErrors.role =
        activeRoles.length === 0 ? 'No active roles available.' : 'Role is required.';
    } else if (!activeRoles.includes(role)) {
      fieldErrors.role = 'Selected role is inactive or unavailable.';
    }

    if (department && !activeDepartments.includes(department)) {
      fieldErrors.department = 'Selected department is inactive or unavailable.';
    }

    setCreateFieldErrors(fieldErrors);
    setCreateErrors(formErrors);

    if (
      formErrors.email ||
      formErrors.phone ||
      fieldErrors.firstName ||
      fieldErrors.lastName ||
      fieldErrors.role ||
      fieldErrors.department
    ) {
      setCreateFormError('');
      return;
    }

    try {
      setIsCreatingUser(true);
      setCreateFormError('');
      setCreateFieldErrors({});
      setUsersErrorMessage('');

      const response = await fetch(`${API_BASE_URL}/users`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          firstName,
          lastName,
          email,
          phone: phone ? `+63${phone}` : '',
          department: department || null,
          role,
          rfidUid: rfidUid || null,
          fingerprintId: fingerprintId || null,
          isActive: true,
        }),
      });

      const data = (await response.json().catch(() => null)) as
        | UserRecord
        | { error?: string; errors?: UserFormFieldErrors & CreateUserErrors; field?: string }
        | null;

      if (
        !response.ok &&
        data &&
        'field' in data &&
        (data.field === 'phone' || data.field === 'email')
      ) {
        setCreateErrors((prev) => ({
          ...prev,
          [data.field as keyof CreateUserErrors]:
            data.error ||
            (data.field === 'phone'
              ? 'Enter a valid 10-digit mobile number starting with 9.'
              : 'Enter a valid email address.'),
        }));
        return;
      }

      if (
        !response.ok &&
        data &&
        'errors' in data &&
        (data.errors?.department ||
          data.errors?.role ||
          data.errors?.firstName ||
          data.errors?.lastName ||
          data.errors?.email ||
          data.errors?.phone)
      ) {
        setCreateFieldErrors(data.errors);
        setCreateErrors({
          email: data.errors.email,
          phone: data.errors.phone,
        });
        return;
      }

      if (!response.ok || !('id' in (data ?? {}))) {
        throw new Error(
          data && typeof data === 'object' && 'error' in data
            ? data.error
            : 'Unable to create user.',
        );
      }

      setUsers((currentUsers) => [data as UserRecord, ...currentUsers]);
      setIsCreateUserOpen(false);
      setNextUserIdPreview(null);
      setCreateForm({
        firstName: '',
        lastName: '',
        email: '',
        phone: '',
        department: '',
        role: activeRoles.includes('Employee') ? 'Employee' : activeRoles[0] || '',
        rfidUid: '',
        fingerprintId: '',
      });
      setCreateErrors({});
      window.dispatchEvent(new CustomEvent('users:changed'));
      window.dispatchEvent(new CustomEvent('roles:changed'));
      window.alert('User created successfully.');
    } catch (error) {
      setCreateFormError(error instanceof Error ? error.message : 'Unable to create user.');
    } finally {
      setIsCreatingUser(false);
    }
  }

  async function saveUserDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (isCreateUserOpen) {
      await submitCreateUserDetails();
      return;
    }

    await submitEditUserDetails();
  }

  const activeDepartments = departments.filter((dept) => dept.is_active).map((dept) => dept.name);

  const activeRoles = roles.filter((role) => role.is_active).map((role) => role.name);

  let editUserIdNote = '';

  if (
    editingUser &&
    editUserIdPreview &&
    editForm.role === editUserIdPreview.role &&
    editForm.role !== (editingUser.role || '').trim()
  ) {
    const currentId = editingUser.employee_id;
    const keepsId =
      currentId.toUpperCase().startsWith(editUserIdPreview.prefix.toUpperCase()) &&
      /^\d+$/.test(currentId.slice(editUserIdPreview.prefix.length));

    editUserIdNote = keepsId
      ? `User ID stays ${currentId}.`
      : `User ID will change from ${currentId} to ${editUserIdPreview.userId} when you save (next available number).`;
  }

  const roleSet = new Set<string>();
  roles.forEach((r) => roleSet.add(r.name));
  users.forEach((u) => {
    if (u.role) roleSet.add(u.role);
  });
  const tableRoleFilterOptions = Array.from(roleSet).sort((a, b) => a.localeCompare(b));

  function validateCreateUserField(
    fieldName: keyof CreateUserErrors,
    value: string,
  ): string | undefined {
    if (fieldName === 'email') {
      if (
        value.trim() &&
        (value.trim().length > 254 ||
          !/^[A-Za-z0-9]+(?:[._%+-][A-Za-z0-9]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/.test(
            value.trim(),
          ))
      )
        return 'Enter a valid email address.';
    }

    if (fieldName === 'phone') {
      if (value.trim() && !/^9\d{9}$/.test(value.trim()))
        return 'Enter a valid 10-digit mobile number starting with 9.';
    }

    return undefined;
  }

  const filteredUsers = useMemo(() => {
    const normalizedSearch = userSearch.trim().toLowerCase();

    return users
      .filter((user) => {
        if (user.is_archived) {
          return false;
        }

        const matchesSearch =
          !normalizedSearch ||
          user.full_name.toLowerCase().includes(normalizedSearch) ||
          user.employee_id.toLowerCase().includes(normalizedSearch) ||
          (user.role || '').toLowerCase().includes(normalizedSearch) ||
          (user.department || '').toLowerCase().includes(normalizedSearch);
        const matchesDepartment =
          departmentFilter === 'All Roles' || user.role === departmentFilter;
        const matchesStatus =
          statusFilter === 'All Status' ||
          (statusFilter === 'Active' ? user.is_active : !user.is_active);

        return matchesSearch && matchesDepartment && matchesStatus;
      })
      .sort(compareUsersBySurname);
  }, [departmentFilter, statusFilter, userSearch, users]);

  const userFilterKey = `${departmentFilter}|${statusFilter}|${userSearch}`;
  const [lastUserFilterKey, setLastUserFilterKey] = useState(userFilterKey);

  if (userFilterKey !== lastUserFilterKey) {
    setLastUserFilterKey(userFilterKey);
    setCurrentPage(1);
  }

  const totalUserRecords = filteredUsers.length;
  const totalUserPages = Math.max(1, Math.ceil(totalUserRecords / USER_MANAGEMENT_PAGE_SIZE));
  const currentUserPage = Math.min(currentPage, totalUserPages);

  const userPageNumbers = useMemo(() => {
    const windowStart = Math.max(1, Math.min(currentUserPage - 1, totalUserPages - 2));
    const windowEnd = Math.min(totalUserPages, windowStart + 2);
    const numbers: number[] = [];

    for (let pageNumber = windowStart; pageNumber <= windowEnd; pageNumber += 1) {
      numbers.push(pageNumber);
    }

    return numbers;
  }, [currentUserPage, totalUserPages]);

  const visibleUsers = useMemo(
    () =>
      filteredUsers
        .slice(
          (currentUserPage - 1) * USER_MANAGEMENT_PAGE_SIZE,
          currentUserPage * USER_MANAGEMENT_PAGE_SIZE,
        )
        .map(toUserDisplayRow),
    [currentUserPage, filteredUsers],
  );

  function exportUsersCsv() {
    const header = [
      'Employee ID',
      'Name',
      'Role',
      'Department',
      'Biometric Status',
      'Access Status',
      'RFID UID',
    ];
    const rows = filteredUsers.map((user) => [
      user.employee_id,
      user.full_name,
      user.role || 'Employee',
      user.department || '-',
      user.fingerprint_id ? 'Registered' : 'Missing',
      user.is_active ? 'Active' : 'Disabled',
      user.rfid_uid || '-',
    ]);
    const blob = new Blob([buildCsv(header, rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `user-management_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const registeredBiometricCount = users.filter((user) => user.fingerprint_id).length;
  const missingBiometricCount = users.length - registeredBiometricCount;
  const inactiveUserCount = users.filter((user) => !user.is_active).length;
  const attendanceMetrics = [
    {
      label: 'Total Users',
      value: users.length.toLocaleString(),
      delta: 'Live',
      Icon: UsersRound,
      tone: 'green',
    },
    {
      label: 'Registered Biometrics',
      value: registeredBiometricCount.toLocaleString(),
      delta: 'Live',
      Icon: Fingerprint,
      tone: 'blue',
    },
    {
      label: 'Missing Biometrics',
      value: missingBiometricCount.toLocaleString(),
      delta: 'Live',
      Icon: AlertTriangle,
      tone: 'amber',
    },
    {
      label: 'Inactive / Disabled',
      value: inactiveUserCount.toLocaleString(),
      delta: 'Live',
      Icon: HardDrive,
      tone: 'red',
    },
  ];

  function clearUserFilters() {
    setUserSearch('');
    setDepartmentFilter('All Roles');
    setStatusFilter('All Status');
  }

  function toggleRfidVisibility(userId: number) {
    setVisibleRfidUserIds((currentIds) => {
      const nextIds = new Set(currentIds);

      if (nextIds.has(userId)) {
        nextIds.delete(userId);
      } else {
        nextIds.add(userId);
      }

      return nextIds;
    });
  }

  return (
    <section className="dashboard-page user-management-page" aria-labelledby="attendance-title">
      <div className="dashboard-hero">
        <header className="dashboard-header user-management-header">
          <div>
            <h1 id="attendance-title">User Management</h1>
            <p>Manage employee attendance, biometric status, and access settings.</p>
          </div>

          <div className="dashboard-actions">
            <button
              className="primary-action-button"
              type="button"
              onClick={() => {
                void refreshOrganizationOptions();
                setIsCreateUserOpen(true);
                setCreateFormError('');
                setCreateFieldErrors({});
                setCreateErrors({});
                setNextUserIdPreview(null);
                const defaultRole = activeRoles.includes('Employee')
                  ? 'Employee'
                  : activeRoles[0] || '';
                setCreateForm({
                  firstName: '',
                  lastName: '',
                  email: '',
                  phone: '',
                  department: '',
                  role: defaultRole,
                  rfidUid: '',
                  fingerprintId: '',
                });
              }}
            >
              + Add New User
            </button>
            <button className="soft-action-button" onClick={exportUsersCsv} type="button">
              <Download size={16} />
              Export
            </button>
          </div>
        </header>

        <div className="stats-grid user-metrics-grid">
          {attendanceMetrics.map(({ Icon, delta, label, tone, value }) => (
            <article className="stat-card user-metric-card" key={label}>
              <span className={`stat-icon ${tone}`}>
                <Icon size={34} />
              </span>
              <div>
                <span>{label}</span>
                <strong>{value}</strong>
                <small>vs yesterday</small>
              </div>
              <span className="stat-delta up">
                <TrendingUp size={15} />
                {delta}
              </span>
            </article>
          ))}
        </div>
      </div>

      <section className="user-table-panel" aria-labelledby="attendance-table-title">
        <h2 id="attendance-table-title">Attendance Users</h2>
        <div className="user-filter-row">
          <label className="user-search-field">
            <Search size={19} aria-hidden="true" />
            <input
              onChange={(event) => setUserSearch(event.target.value)}
              placeholder="Search by name, ID, role, department..."
              type="search"
              value={userSearch}
            />
          </label>

          <select
            aria-label="Filter by user status"
            onChange={(event) => setStatusFilter(event.target.value)}
            value={statusFilter}
          >
            <option>All Status</option>
            <option>Active</option>
            <option>Disabled</option>
          </select>

          <select
            aria-label="Filter by role"
            onChange={(event) => setDepartmentFilter(event.target.value)}
            value={departmentFilter}
          >
            <option>All Roles</option>
            {tableRoleFilterOptions.map((role) => (
              <option key={role}>{role}</option>
            ))}
          </select>

          <button
            className="soft-action-button clear-filter-button"
            onClick={clearUserFilters}
            type="button"
          >
            Clear Filter
          </button>
        </div>

        <div className="user-table-wrap">
          <table className="managed-table user-management-table user-list-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                <th>Department</th>
                <th>Biometric Status</th>
                <th>Access Status</th>
                <th>RFID</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoadingUsers ? (
                <tr>
                  <td className="module-table-message" colSpan={7}>
                    Loading users...
                  </td>
                </tr>
              ) : usersErrorMessage ? (
                <tr>
                  <td className="module-table-message error" colSpan={7}>
                    {usersErrorMessage}
                  </td>
                </tr>
              ) : visibleUsers.length === 0 ? (
                <tr>
                  <td className="module-table-message" colSpan={7}>
                    No users found.
                  </td>
                </tr>
              ) : (
                visibleUsers.map((user) => {
                  const countdown = user.expirationDate
                    ? formatExpiryCountdown(user.expirationDate, now)
                    : null;

                  return (
                    <tr key={user.id}>
                      <td>
                        <span className="managed-user-cell">
                          <span className={`managed-avatar ${user.avatarTone}`}>
                            {user.avatar}
                            {user.online ? <i aria-hidden="true" /> : null}
                          </span>
                          <span>
                            <strong>{user.name}</strong>
                            <small>
                              {user.employeeId}
                              {countdown ? (
                                <span
                                  className={`expiry-badge${countdown.isExpired ? ' expired' : ''}`}
                                  title={formatSubmittedDate(
                                    user.expirationDate as string,
                                    dateTimeSettings,
                                  )}
                                >
                                  {' · '}
                                  {countdown.isExpired
                                    ? 'Expired'
                                    : `Expires in ${countdown.label}`}
                                </span>
                              ) : null}
                            </small>
                          </span>
                        </span>
                      </td>
                      <td>{user.role}</td>
                      <td>{user.department}</td>
                      <td>
                        <span className={`user-status-pill ${user.biometricTone}`}>
                          {attendanceStatusIcon(user.biometricStatus)}
                          {user.biometricStatus}
                        </span>
                      </td>
                      <td>
                        <span className={`user-status-pill ${user.accessTone}`}>
                          {attendanceStatusIcon(user.accessStatus)}
                          {user.accessStatus}
                        </span>
                      </td>
                      <td>
                        <span className="rfid-mask-cell">
                          <span>
                            {visibleRfidUserIds.has(user.id)
                              ? user.rfidUid
                              : maskRfid(user.rfidUid)}
                          </span>
                          {user.rfidUid !== '-' ? (
                            <button
                              aria-label={
                                visibleRfidUserIds.has(user.id)
                                  ? `Hide RFID for ${user.name}`
                                  : `Show RFID for ${user.name}`
                              }
                              onClick={() => toggleRfidVisibility(user.id)}
                              type="button"
                            >
                              {visibleRfidUserIds.has(user.id) ? (
                                <EyeOff size={13} />
                              ) : (
                                <Eye size={13} />
                              )}
                            </button>
                          ) : null}
                        </span>
                      </td>
                      <td>
                        <span className="user-row-actions">
                          <button
                            className={user.accessStatus === 'Disabled' ? 'activate' : 'deactivate'}
                            type="button"
                            data-tooltip={
                              user.accessStatus === 'Disabled' ? 'Activate' : 'Deactivate'
                            }
                            aria-label={
                              user.accessStatus === 'Disabled'
                                ? `Activate ${user.name}`
                                : `Deactivate ${user.name}`
                            }
                            disabled={updatingUserId === user.id}
                            onClick={() =>
                              void updateUserStatus(user.id, user.accessStatus === 'Disabled')
                            }
                          >
                            <Power size={15} />
                          </button>
                          <button
                            className="delete"
                            type="button"
                            title="Delete"
                            data-tooltip="Delete"
                            aria-label={`Delete ${user.name}`}
                            disabled={updatingUserId === user.id}
                            onClick={() => void deleteUser(user.id)}
                          >
                            <Trash2 size={15} />
                          </button>
                          <button
                            className="edit"
                            type="button"
                            title="Edit"
                            data-tooltip="Edit"
                            aria-label={`Edit ${user.name}`}
                            disabled={updatingUserId === user.id}
                            onClick={() => openUserEditor(user.id)}
                          >
                            <Pencil size={15} />
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <footer className="user-table-footer">
          <span>
            Showing{' '}
            {totalUserRecords === 0 ? 0 : (currentUserPage - 1) * USER_MANAGEMENT_PAGE_SIZE + 1} to{' '}
            {Math.min(currentUserPage * USER_MANAGEMENT_PAGE_SIZE, totalUserRecords)} of{' '}
            {totalUserRecords.toLocaleString()} entries
          </span>
          <div className="user-pagination" aria-label="Pagination">
            <button
              type="button"
              aria-label="Previous page"
              disabled={currentUserPage <= 1}
              onClick={() => setCurrentPage(currentUserPage - 1)}
            >
              <ChevronLeft size={15} />
            </button>
            {userPageNumbers.map((pageNumber) => (
              <button
                className={pageNumber === currentUserPage ? 'active' : ''}
                key={pageNumber}
                onClick={() => setCurrentPage(pageNumber)}
                type="button"
              >
                {pageNumber}
              </button>
            ))}
            <button
              type="button"
              aria-label="Next page"
              disabled={currentUserPage >= totalUserPages}
              onClick={() => setCurrentPage(currentUserPage + 1)}
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </footer>
      </section>

      {editingUser ? (
        <div className="user-edit-backdrop" role="presentation" onMouseDown={closeUserEditor}>
          <form
            aria-labelledby="user-edit-title"
            className="user-edit-dialog user-create-dialog"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => void saveUserDetails(event)}
          >
            <header>
              <div>
                <h2 id="user-edit-title">Edit User</h2>
                <p>Update user credentials, RFID details, and biometric summary.</p>
              </div>
              <button
                aria-label="Close edit user form"
                className="user-edit-close"
                disabled={updatingUserId === editingUser.id}
                onClick={closeUserEditor}
                type="button"
              >
                <X size={18} />
              </button>
            </header>

            <section className="user-edit-section" aria-labelledby="user-edit-credentials-title">
              <h3 id="user-edit-credentials-title">
                <span>1</span>
                User Credentials
              </h3>
              <div className="user-edit-grid two-columns">
                <label className="user-edit-field">
                  <span>Employee / User ID *</span>
                  <input readOnly value={editingUser.employee_id} />
                </label>

                <label className="user-edit-field">
                  <span>First Name *</span>
                  <input
                    aria-invalid={Boolean(editFieldErrors.firstName)}
                    autoFocus
                    onBlur={() =>
                      setEditFieldErrors((current) => ({
                        ...current,
                        firstName: validateNamePart('First name', editForm.firstName.trim()),
                      }))
                    }
                    onChange={(event) => {
                      const firstName = stripNonLetters(event.target.value);
                      setEditForm((currentForm) => ({ ...currentForm, firstName }));
                      setEditFieldErrors((current) => ({
                        ...current,
                        firstName: validateNamePart('First name', firstName.trim()),
                      }));
                    }}
                    value={editForm.firstName}
                  />
                  {editFieldErrors.firstName ? (
                    <small className="field-error">{editFieldErrors.firstName}</small>
                  ) : null}
                </label>

                <label className="user-edit-field">
                  <span>Last Name *</span>
                  <input
                    aria-invalid={Boolean(editFieldErrors.lastName)}
                    onBlur={() =>
                      setEditFieldErrors((current) => ({
                        ...current,
                        lastName: validateNamePart('Last name', editForm.lastName.trim()),
                      }))
                    }
                    onChange={(event) => {
                      const lastName = stripNonLetters(event.target.value);
                      setEditForm((currentForm) => ({ ...currentForm, lastName }));
                      setEditFieldErrors((current) => ({
                        ...current,
                        lastName: validateNamePart('Last name', lastName.trim()),
                      }));
                    }}
                    value={editForm.lastName}
                  />
                  {editFieldErrors.lastName ? (
                    <small className="field-error">{editFieldErrors.lastName}</small>
                  ) : null}
                </label>

                <label className="user-edit-field">
                  <span>Email</span>
                  <input
                    aria-describedby={editErrors.email ? 'edit-email-error' : undefined}
                    aria-invalid={Boolean(editErrors.email)}
                    autoComplete="email"
                    onBlur={() => {
                      const error = validateCreateUserField('email', editForm.email);
                      setEditErrors((prev) => ({ ...prev, email: error }));
                    }}
                    onChange={(event) => {
                      const sanitized = event.target.value.replace(/[^A-Za-z0-9._%+@-]/g, '');
                      setEditForm((currentForm) => ({ ...currentForm, email: sanitized }));
                      setEditErrors((prev) => ({
                        ...prev,
                        email: validateCreateUserField('email', sanitized),
                      }));
                      setEditFormError('');
                    }}
                    type="email"
                    value={editForm.email}
                  />
                  {editErrors.email ? (
                    <span className="field-error" id="edit-email-error">
                      {editErrors.email}
                    </span>
                  ) : null}
                </label>

                <label className="user-edit-field">
                  <span>Phone (+63)</span>
                  <input
                    aria-describedby={editErrors.phone ? 'edit-phone-error' : undefined}
                    aria-invalid={Boolean(editErrors.phone)}
                    autoComplete="tel-national"
                    inputMode="numeric"
                    maxLength={10}
                    onBlur={() => {
                      const error = validateCreateUserField('phone', editForm.phone);
                      setEditErrors((prev) => ({ ...prev, phone: error }));
                    }}
                    onChange={(event) => {
                      const sanitized = event.target.value.replace(/\D/g, '').slice(0, 10);
                      setEditForm((currentForm) => ({ ...currentForm, phone: sanitized }));
                      if (editErrors.phone && !validateCreateUserField('phone', sanitized)) {
                        setEditErrors((prev) => ({ ...prev, phone: undefined }));
                      }
                      setEditFormError('');
                    }}
                    placeholder="9171234567"
                    type="tel"
                    value={editForm.phone}
                  />
                  {editErrors.phone ? (
                    <span className="field-error" id="edit-phone-error">
                      {editErrors.phone}
                    </span>
                  ) : null}
                </label>

                <label className="user-edit-field">
                  <span>Role *</span>
                  <select
                    aria-invalid={Boolean(editFieldErrors.role)}
                    onChange={(event) => {
                      const role = event.target.value;
                      setEditForm((currentForm) => ({ ...currentForm, role }));
                      setEditFieldErrors((currentErrors) => ({
                        ...currentErrors,
                        role: undefined,
                      }));
                    }}
                    value={editForm.role}
                  >
                    {editingUser.role && !activeRoles.includes(editingUser.role) ? (
                      <option disabled value={editingUser.role}>
                        {editingUser.role} (
                        {roles.some(
                          (r) => r.name.toLowerCase() === (editingUser.role ?? '').toLowerCase(),
                        )
                          ? 'Inactive'
                          : 'Deleted'}
                        )
                      </option>
                    ) : null}
                    {activeRoles.length === 0 &&
                    (!editingUser.role || activeRoles.includes(editingUser.role)) ? (
                      <option disabled value="">
                        No active roles available
                      </option>
                    ) : (
                      activeRoles.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))
                    )}
                  </select>
                  {editFieldErrors.role ? (
                    <small className="field-error">{editFieldErrors.role}</small>
                  ) : null}
                  {editUserIdNote ? <small>{editUserIdNote}</small> : null}
                </label>

                <label className="user-edit-field">
                  <span>Department</span>
                  <select
                    aria-invalid={Boolean(editFieldErrors.department)}
                    onChange={(event) => {
                      const department = event.target.value;
                      setEditForm((currentForm) => ({ ...currentForm, department }));
                      setEditFieldErrors((currentErrors) => ({
                        ...currentErrors,
                        department: undefined,
                      }));
                    }}
                    value={editForm.department}
                  >
                    {editingUser.department &&
                    !activeDepartments.includes(editingUser.department) ? (
                      <option disabled value={editingUser.department}>
                        {editingUser.department} (
                        {departments.some(
                          (d) =>
                            d.name.toLowerCase() === (editingUser.department ?? '').toLowerCase(),
                        )
                          ? 'Inactive'
                          : 'Deleted'}
                        )
                      </option>
                    ) : null}
                    {activeDepartments.length === 0 &&
                    (!editingUser.department ||
                      activeDepartments.includes(editingUser.department)) ? (
                      <option disabled value="">
                        No active departments available
                      </option>
                    ) : (
                      <>
                        <option value="">Choose department</option>
                        {activeDepartments.map((department) => (
                          <option key={department} value={department}>
                            {department}
                          </option>
                        ))}
                      </>
                    )}
                  </select>
                  {editFieldErrors.department ? (
                    <small className="field-error">{editFieldErrors.department}</small>
                  ) : null}
                </label>
              </div>

              <div className="user-edit-grid three-columns">
                <label className="user-edit-field">
                  <span>RFID UID</span>
                  <input readOnly value={editForm.rfidUid} placeholder="Enter RFID UID" />
                </label>

                <button
                  className="user-edit-scan-button"
                  onClick={() => void openRfidScanner()}
                  type="button"
                >
                  R<span>Scan RFID</span>
                </button>

                <label className="user-edit-field">
                  <span>Account Status *</span>
                  <select disabled value={editingUser.is_active ? 'Active' : 'Disabled'}>
                    <option>Active</option>
                    <option>Disabled</option>
                  </select>
                </label>
              </div>
            </section>

            <section className="user-edit-section" aria-labelledby="user-edit-fingerprint-title">
              <h3 id="user-edit-fingerprint-title">
                <span>2</span>
                Fingerprint Registration
              </h3>
              <p>Scan the user's fingerprint to complete biometric setup.</p>
              <div className="user-edit-fingerprint-row">
                <div>
                  <strong>Fingerprint Status:</strong>
                  <span
                    className={`user-status-pill ${
                      editingUser.fingerprint_id ? 'success' : 'danger'
                    }`}
                  >
                    {editingUser.fingerprint_id ? 'Registered' : 'Missing'}
                  </span>
                </div>
                <button
                  className="primary-action-button user-edit-scan-fingerprint"
                  onClick={openFingerprintScanner}
                  type="button"
                >
                  <Fingerprint size={18} />
                  <span>Scan Fingerprint</span>
                </button>
              </div>
            </section>

            <section className="user-edit-section" aria-labelledby="user-edit-summary-title">
              <h3 id="user-edit-summary-title">
                <span>3</span>
                Registration Summary
              </h3>
              <div className="user-edit-summary">
                <div>
                  <span>
                    Device
                    <small>-</small>
                  </span>
                </div>
                <div>
                  <span>
                    Assigned User
                    <small>
                      {[editForm.firstName, editForm.lastName].filter(Boolean).join(' ') || '-'}
                    </small>
                  </span>
                </div>
                <div>
                  <span>
                    Department
                    <small>
                      {editForm.department
                        ? !activeDepartments.includes(editForm.department)
                          ? `${editForm.department} (${departments.some((d) => d.name.toLowerCase() === editForm.department.toLowerCase()) ? 'Inactive' : 'Deleted'})`
                          : editForm.department
                        : '-'}
                    </small>
                  </span>
                </div>
                <div>
                  <span>
                    RFID Status
                    <small>{editForm.rfidUid ? 'Registered' : 'Pending'}</small>
                  </span>
                </div>
                <div>
                  <span>
                    Biometric Status
                    <small>{editingUser.fingerprint_id ? 'Registered' : 'Missing'}</small>
                  </span>
                </div>
                <div>
                  <span>
                    Device Status
                    <small>Pending Setup</small>
                  </span>
                </div>
              </div>
            </section>

            {editFormError ? (
              <p className="module-table-message error" role="alert">
                {editFormError}
              </p>
            ) : null}

            <footer>
              <button
                className="soft-action-button"
                disabled={updatingUserId === editingUser.id}
                onClick={closeUserEditor}
                type="button"
              >
                Cancel
              </button>
              <button
                className="primary-action-button"
                disabled={updatingUserId === editingUser.id}
                type="submit"
              >
                {updatingUserId === editingUser.id ? 'Saving...' : 'Save'}
              </button>
            </footer>
          </form>
        </div>
      ) : null}

      {isCreateUserOpen ? (
        <div
          className="user-edit-backdrop"
          role="presentation"
          onMouseDown={() => setIsCreateUserOpen(false)}
        >
          <form
            aria-labelledby="create-user-title"
            className="user-edit-dialog user-create-dialog"
            noValidate
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => void saveUserDetails(event)}
          >
            <header>
              <div>
                <h2 id="create-user-title">Add New User</h2>
                <p>Enter user credentials, RFID UID, and fingerprint tracking details.</p>
              </div>
              <button
                aria-label="Close add user form"
                className="user-edit-close"
                disabled={isCreatingUser}
                onClick={() => setIsCreateUserOpen(false)}
                type="button"
              >
                <X size={18} />
              </button>
            </header>

            <section className="user-edit-section" aria-labelledby="create-user-credentials-title">
              <h3 id="create-user-credentials-title">
                <span>1</span>
                User Credentials
              </h3>
              <div className="user-edit-grid two-columns">
                <label className="user-edit-field">
                  <span>User ID</span>
                  <input
                    readOnly
                    placeholder={createForm.role ? '' : 'Assigned automatically'}
                    value={
                      nextUserIdPreview?.role === createForm.role ? nextUserIdPreview.userId : ''
                    }
                  />
                </label>

                <label className="user-edit-field">
                  <span>First Name *</span>
                  <input
                    aria-invalid={Boolean(createFieldErrors.firstName)}
                    autoFocus
                    onBlur={() =>
                      setCreateFieldErrors((current) => ({
                        ...current,
                        firstName: validateNamePart('First name', createForm.firstName.trim()),
                      }))
                    }
                    onChange={(event) => {
                      const firstName = stripNonLetters(event.target.value);
                      setCreateForm((currentForm) => ({ ...currentForm, firstName }));
                      setCreateFieldErrors((current) => ({
                        ...current,
                        firstName: validateNamePart('First name', firstName.trim()),
                      }));
                    }}
                    value={createForm.firstName}
                  />
                  {createFieldErrors.firstName ? (
                    <small className="field-error">{createFieldErrors.firstName}</small>
                  ) : null}
                </label>
                <label className="user-edit-field">
                  <span>Last Name *</span>
                  <input
                    aria-invalid={Boolean(createFieldErrors.lastName)}
                    onBlur={() =>
                      setCreateFieldErrors((current) => ({
                        ...current,
                        lastName: validateNamePart('Last name', createForm.lastName.trim()),
                      }))
                    }
                    onChange={(event) => {
                      const lastName = stripNonLetters(event.target.value);
                      setCreateForm((currentForm) => ({ ...currentForm, lastName }));
                      setCreateFieldErrors((current) => ({
                        ...current,
                        lastName: validateNamePart('Last name', lastName.trim()),
                      }));
                    }}
                    value={createForm.lastName}
                  />
                  {createFieldErrors.lastName ? (
                    <small className="field-error">{createFieldErrors.lastName}</small>
                  ) : null}
                </label>

                <label className="user-edit-field">
                  <span>Email</span>
                  <input
                    aria-describedby={createErrors.email ? 'create-email-error' : undefined}
                    aria-invalid={Boolean(createErrors.email)}
                    autoComplete="email"
                    onBlur={() => {
                      const error = validateCreateUserField('email', createForm.email);
                      setCreateErrors((prev) => ({ ...prev, email: error }));
                    }}
                    onChange={(event) => {
                      const sanitized = event.target.value.replace(/[^A-Za-z0-9._%+@-]/g, '');
                      setCreateForm((currentForm) => ({ ...currentForm, email: sanitized }));
                      setCreateErrors((prev) => ({
                        ...prev,
                        email: validateCreateUserField('email', sanitized),
                      }));
                      setCreateFormError('');
                    }}
                    type="email"
                    value={createForm.email}
                  />
                  {createErrors.email ? (
                    <span className="field-error" id="create-email-error">
                      {createErrors.email}
                    </span>
                  ) : null}
                </label>

                <label className="user-edit-field">
                  <span>Phone (+63)</span>
                  <input
                    aria-describedby={createErrors.phone ? 'create-phone-error' : undefined}
                    aria-invalid={Boolean(createErrors.phone)}
                    autoComplete="tel-national"
                    inputMode="numeric"
                    maxLength={10}
                    onBlur={() => {
                      const error = validateCreateUserField('phone', createForm.phone);
                      setCreateErrors((prev) => ({ ...prev, phone: error }));
                    }}
                    onChange={(event) => {
                      const sanitized = event.target.value.replace(/\D/g, '').slice(0, 10);
                      setCreateForm((currentForm) => ({ ...currentForm, phone: sanitized }));
                      if (createErrors.phone && !validateCreateUserField('phone', sanitized)) {
                        setCreateErrors((prev) => ({ ...prev, phone: undefined }));
                      }
                    }}
                    placeholder="9171234567"
                    type="tel"
                    value={createForm.phone}
                  />
                  {createErrors.phone ? (
                    <span className="field-error" id="create-phone-error">
                      {createErrors.phone}
                    </span>
                  ) : null}
                </label>

                <label className="user-edit-field">
                  <span>Role *</span>
                  <select
                    aria-invalid={Boolean(createFieldErrors.role)}
                    onChange={(event) => {
                      const role = event.target.value;
                      setCreateForm((currentForm) => ({
                        ...currentForm,
                        role,
                      }));
                      setCreateFieldErrors((currentErrors) => ({
                        ...currentErrors,
                        role: undefined,
                      }));
                    }}
                    value={createForm.role}
                  >
                    {activeRoles.length === 0 ? (
                      <option disabled value="">
                        No active roles available
                      </option>
                    ) : (
                      activeRoles.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))
                    )}
                  </select>
                  {createFieldErrors.role ? (
                    <small className="field-error">{createFieldErrors.role}</small>
                  ) : null}
                </label>

                <label className="user-edit-field">
                  <span>Department</span>
                  <select
                    aria-invalid={Boolean(createFieldErrors.department)}
                    onChange={(event) => {
                      const department = event.target.value;
                      setCreateForm((currentForm) => ({ ...currentForm, department }));
                      setCreateFieldErrors((currentErrors) => ({
                        ...currentErrors,
                        department: undefined,
                      }));
                    }}
                    value={createForm.department}
                  >
                    {activeDepartments.length === 0 ? (
                      <option disabled value="">
                        No active departments available
                      </option>
                    ) : (
                      <>
                        <option value="">Choose department</option>
                        {activeDepartments.map((department) => (
                          <option key={department} value={department}>
                            {department}
                          </option>
                        ))}
                      </>
                    )}
                  </select>
                  {createFieldErrors.department ? (
                    <small className="field-error">{createFieldErrors.department}</small>
                  ) : null}
                </label>
              </div>
            </section>

            <section className="user-edit-section" aria-labelledby="create-user-peripherals-title">
              <h3 id="create-user-peripherals-title">
                <span>2</span>
                Hardware Enrollment
              </h3>
              <div className="user-edit-grid hardware-columns">
                <label className="user-edit-field">
                  <span>RFID UID</span>
                  <input readOnly value={createForm.rfidUid} placeholder="Scan or enter RFID UID" />
                </label>

                <button
                  className="user-edit-scan-button"
                  onClick={() => {
                    void openRfidScanner();
                  }}
                  type="button"
                >
                  R<span>Scan RFID</span>
                </button>

                <label className="user-edit-field">
                  <span>Fingerprint ID</span>
                  <input
                    readOnly
                    value={createForm.fingerprintId}
                    placeholder="Scan or enter fingerprint"
                  />
                </label>

                <button
                  className="user-edit-scan-button"
                  onClick={openFingerprintScanner}
                  type="button"
                >
                  <Fingerprint size={14} />
                  <span>Scan Fingerprint</span>
                </button>
              </div>
            </section>

            <section className="user-edit-section" aria-labelledby="create-user-summary-title">
              <h3 id="create-user-summary-title">
                <span>3</span>
                Registration Summary
              </h3>
              <div className="user-edit-summary">
                <div>
                  <span>
                    Device
                    <small>-</small>
                  </span>
                </div>
                <div>
                  <span>
                    Assigned User
                    <small>
                      {[createForm.firstName, createForm.lastName].filter(Boolean).join(' ') || '-'}
                    </small>
                  </span>
                </div>
                <div>
                  <span>
                    Department
                    <small>{createForm.department || '-'}</small>
                  </span>
                </div>
                <div>
                  <span>
                    RFID Status
                    <small>{createForm.rfidUid ? 'Registered' : 'Pending'}</small>
                  </span>
                </div>
                <div>
                  <span>
                    Biometric Status
                    <small>{createForm.fingerprintId ? 'Registered' : 'Missing'}</small>
                  </span>
                </div>
                <div>
                  <span>
                    Device Status
                    <small>Pending Setup</small>
                  </span>
                </div>
              </div>
            </section>

            {createFormError ? (
              <p className="module-table-message error" role="alert">
                {createFormError}
              </p>
            ) : null}

            <footer>
              <button
                className="soft-action-button"
                disabled={isCreatingUser}
                onClick={() => setIsCreateUserOpen(false)}
                type="button"
              >
                Cancel
              </button>
              <button className="primary-action-button" disabled={isCreatingUser} type="submit">
                {isCreatingUser ? 'Saving...' : 'Save'}
              </button>
            </footer>
          </form>
        </div>
      ) : null}

      {(editingUser || isCreateUserOpen) && isRfidScannerOpen ? (
        <div className="rfid-scan-backdrop" role="presentation">
          <section className="rfid-scan-modal" aria-labelledby="rfid-scan-title" role="dialog">
            <header>
              <div className="rfid-scan-brand">
                <span aria-hidden="true">ID</span>
                <div>
                  <strong>EINGRESS</strong>
                  <small>ATTENDANCE KIOSK</small>
                </div>
              </div>
              <button
                aria-label="Close RFID scanner"
                onClick={() => setIsRfidScannerOpen(false)}
                type="button"
              >
                X
              </button>
            </header>

            <div className="rfid-scan-visual" aria-hidden="true">
              <span className="rfid-id-card-symbol">
                <i />
                <span>
                  <b />
                  <b />
                  <b />
                </span>
              </span>
            </div>

            <h2 id="rfid-scan-title">Place new ID</h2>
            <p>Your ID is being registered... Please wait.</p>
            <label className="rfid-scan-input">
              <span>RFID Number</span>
              <input
                autoFocus
                inputMode="numeric"
                onChange={(event) => setRfidScanInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    captureTypedRfid();
                  }
                }}
                placeholder="Tap card or enter RFID"
                value={rfidScanInput}
              />
            </label>
            <button className="rfid-scan-capture-button" onClick={captureTypedRfid} type="button">
              Use RFID
            </button>
            <div className="rfid-scan-dots" aria-hidden="true" />
          </section>
        </div>
      ) : null}

      {(editingUser || isCreateUserOpen) && isFingerprintScannerOpen ? (
        <div className="rfid-scan-backdrop" role="presentation">
          <section
            aria-labelledby="fingerprint-scan-title"
            className="rfid-scan-modal fingerprint-scan-modal"
            role="dialog"
          >
            <header>
              <div className="rfid-scan-brand">
                <span aria-hidden="true">ID</span>
                <div>
                  <strong>EINGRESS</strong>
                  <small>ATTENDANCE KIOSK</small>
                </div>
              </div>
              <button
                aria-label="Close fingerprint scanner"
                onClick={() => setIsFingerprintScannerOpen(false)}
                type="button"
              >
                X
              </button>
            </header>

            <div className="rfid-scan-visual fingerprint-scan-visual" aria-hidden="true">
              <Fingerprint size={76} strokeWidth={2.2} />
            </div>

            <h2 id="fingerprint-scan-title">Scan Your Fingerprint</h2>
            <p>Place finger on the scanner or enter fingerprint ID.</p>
            <label className="rfid-scan-input">
              <span>Fingerprint ID</span>
              <input
                autoFocus
                onChange={(event) => setFingerprintScanInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    captureTypedFingerprint();
                  }
                }}
                placeholder="Enter fingerprint ID"
                value={fingerprintScanInput}
              />
            </label>
            <button
              className="rfid-scan-capture-button"
              onClick={captureTypedFingerprint}
              type="button"
            >
              Use Fingerprint ID
            </button>
            <div className="rfid-scan-dots" aria-hidden="true" />
          </section>
        </div>
      ) : null}
    </section>
  );
}

async function fetchAttendanceSnapshot(accessToken: string, signal?: AbortSignal) {
  const headers = { Authorization: `Bearer ${accessToken}` };
  const [recordsResponse, summaryResponse, usersResponse] = await Promise.all([
    fetch(`${API_BASE_URL}/attendance`, { headers, signal }),
    fetch(`${API_BASE_URL}/attendance/summary`, { headers, signal }),
    fetch(`${API_BASE_URL}/users`, { headers, signal }),
  ]);

  const recordsData = (await recordsResponse.json().catch(() => null)) as
    | AttendanceRecord[]
    | { error?: string }
    | null;

  if (!recordsResponse.ok || !Array.isArray(recordsData)) {
    throw new Error(
      !Array.isArray(recordsData) && recordsData?.error
        ? recordsData.error
        : 'Unable to load attendance records.',
    );
  }

  const summaryData = (await summaryResponse.json().catch(() => null)) as AttendanceSummary | null;
  const usersData = (await usersResponse.json().catch(() => null)) as UserRecord[] | null;

  return {
    records: recordsData,
    summary: summaryResponse.ok ? summaryData : null,
    totalUsers: Array.isArray(usersData)
      ? usersData.filter((user) => !user.is_archived).length
      : null,
  };
}

export function AttendanceManagementPage() {
  const { session } = useAuth();
  const dateTimeSettings = useDateTimeSettings();
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [summary, setSummary] = useState<AttendanceSummary | null>(null);
  const [totalUsers, setTotalUsers] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    const accessToken = session?.accessToken;
    if (!accessToken) {
      return;
    }

    const initialController = new AbortController();
    let refreshController: AbortController | null = null;
    let latestRequestId = 0;

    async function syncAttendance(silent: boolean, signal: AbortSignal, token: string) {
      const requestId = ++latestRequestId;

      try {
        const snapshot = await fetchAttendanceSnapshot(token, signal);

        if (signal.aborted || requestId !== latestRequestId) {
          return;
        }

        setRecords(snapshot.records);
        setSummary(snapshot.summary);
        setTotalUsers(snapshot.totalUsers);
        setErrorMessage('');
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return;
        }

        if (!silent && requestId === latestRequestId) {
          setErrorMessage(
            error instanceof Error ? error.message : 'Unable to load attendance records.',
          );
        }
      } finally {
        if (!signal.aborted && !silent && requestId === latestRequestId) {
          setIsLoading(false);
        }
      }
    }

    void syncAttendance(false, initialController.signal, accessToken);

    const triggerRealtimeRefresh = () => {
      refreshController?.abort();
      refreshController = new AbortController();
      void syncAttendance(true, refreshController.signal, accessToken);
    };

    const unsubscribe = subscribeRealtimeMessages(
      (message) => {
        if (message.type === 'attendance:changed' || message.type === 'users:changed') {
          triggerRealtimeRefresh();
        }
      },
      { onReconnect: triggerRealtimeRefresh },
    );

    return () => {
      initialController.abort();
      refreshController?.abort();
      unsubscribe();
    };
  }, [session?.accessToken]);

  const effectiveIsLoading = Boolean(session?.accessToken) && isLoading;
  const effectiveErrorMessage = session?.accessToken
    ? errorMessage
    : 'Please sign in again to view attendance records.';

  const attendanceRows = useMemo(
    () =>
      records.map((record) => [
        record.employee_id,
        record.full_name,
        record.role || '-',
        formatClockTime(record.check_in_at, dateTimeSettings),
        formatClockTime(record.check_out_at, dateTimeSettings),
        record.status,
        formatWorkedMinutes(record.total_minutes),
      ]),
    [records, dateTimeSettings],
  );

  const attendanceMetrics = [
    {
      label: 'Total Users',
      value: totalUsers,
      Icon: UsersRound,
      tone: 'green',
    },
    {
      label: "Today's Attendance",
      value: summary ? (summary.attended ?? summary.present + summary.late) : null,
      Icon: Fingerprint,
      tone: 'blue',
    },
    {
      label: 'Late',
      value: summary?.late ?? null,
      Icon: AlertTriangle,
      tone: 'amber',
    },
    {
      label: 'Absent',
      value: summary?.absent ?? null,
      Icon: Archive,
      tone: 'red',
    },
  ];

  return (
    <section className="module-page">
      <PageHeader
        title="Attendance Management"
        description="Monitor and manage attendance records in real-time."
      />

      <div className="module-stats-grid">
        {attendanceMetrics.map(({ Icon, label, tone, value }) => (
          <article className="module-stat-card" key={label}>
            <span className={`stat-icon ${tone}`}>
              <Icon size={30} />
            </span>
            <div>
              <span>{label}</span>
              <strong>{value === null ? '-' : value.toLocaleString()}</strong>
              <small>Today</small>
            </div>
          </article>
        ))}
      </div>

      <ModuleTable
        title="Today's Attendance"
        columns={['Employee ID', 'Name', 'Role', 'Time In', 'Time Out', 'Status', 'Total Hours']}
        rows={attendanceRows}
        isLoading={effectiveIsLoading}
        errorMessage={effectiveErrorMessage}
        emptyMessage="No attendance records found for today."
      />
    </section>
  );
}

export function EnrollmentRequestsPage() {
  const { session } = useAuth();
  const dateTimeSettings = useDateTimeSettings();
  const [requests, setRequests] = useState<EnrollmentRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [selectedRequest, setSelectedRequest] = useState<EnrollmentRequest | null>(null);
  const [updatingRequestId, setUpdatingRequestId] = useState<number | null>(null);
  const [nameFilter, setNameFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<EnrollmentStatusFilter>('All');
  const [departmentFilter, setDepartmentFilter] = useState('All');
  const [startDateFilter, setStartDateFilter] = useState('');
  const [endDateFilter, setEndDateFilter] = useState('');

  useEffect(() => {
    const controller = new AbortController();

    async function loadEnrollmentRequests() {
      if (!session?.accessToken) {
        setErrorMessage('Please sign in again to view enrollment requests.');
        setIsLoading(false);
        return;
      }

      try {
        setIsLoading(true);
        setErrorMessage('');

        const response = await fetch(`${API_BASE_URL}/enrollment-requests`, {
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
          },
          signal: controller.signal,
        });

        const data = (await response.json().catch(() => null)) as
          | EnrollmentRequest[]
          | { error?: string }
          | null;

        if (!response.ok || !Array.isArray(data)) {
          throw new Error(
            !Array.isArray(data) && data?.error
              ? data.error
              : 'Unable to load enrollment requests.',
          );
        }

        setRequests(data);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return;
        }

        setErrorMessage(
          error instanceof Error ? error.message : 'Unable to load enrollment requests.',
        );
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }

    void loadEnrollmentRequests();
    return () => {
      controller.abort();
    };
  }, [session?.accessToken]);

  async function updateEnrollmentStatus(id: number, status: 'Approved' | 'Rejected') {
    if (!session?.accessToken) {
      setErrorMessage('Please sign in again to update enrollment requests.');
      return;
    }

    try {
      setUpdatingRequestId(id);
      setErrorMessage('');

      const response = await fetch(`${API_BASE_URL}/enrollment-requests/${id}/status`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status }),
      });

      const data = (await response.json().catch(() => null)) as
        | EnrollmentRequest
        | { error?: string }
        | null;

      if (!response.ok || !isEnrollmentRequest(data)) {
        const responseError =
          data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
            ? data.error
            : 'Unable to update enrollment request.';

        throw new Error(responseError);
      }

      setRequests((currentRequests) =>
        currentRequests.map((request) => (request.id === id ? data : request)),
      );
      setSelectedRequest((currentRequest) => (currentRequest?.id === id ? data : currentRequest));
      window.dispatchEvent(new Event('enrollment-requests:changed'));
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Unable to update enrollment request.',
      );
    } finally {
      setUpdatingRequestId(null);
    }
  }

  const departmentOptions = useMemo(
    () =>
      Array.from(new Set(requests.map((request) => request.department).filter(Boolean))).sort(
        (departmentA, departmentB) => departmentA.localeCompare(departmentB),
      ),
    [requests],
  );

  const filteredRequests = useMemo(() => {
    const normalizedNameFilter = nameFilter.trim().toLowerCase();

    return requests.filter((request) => {
      const submittedDate = toDateInputValue(request.submitted_at);
      const matchesName =
        !normalizedNameFilter ||
        request.full_name.toLowerCase().includes(normalizedNameFilter) ||
        request.employee_id.toLowerCase().includes(normalizedNameFilter) ||
        request.request_code.toLowerCase().includes(normalizedNameFilter);
      const matchesStatus = statusFilter === 'All' || request.status === statusFilter;
      const matchesDepartment =
        departmentFilter === 'All' || request.department === departmentFilter;
      const matchesStartDate = !startDateFilter || submittedDate >= startDateFilter;
      const matchesEndDate = !endDateFilter || submittedDate <= endDateFilter;

      return (
        matchesName && matchesStatus && matchesDepartment && matchesStartDate && matchesEndDate
      );
    });
  }, [departmentFilter, endDateFilter, nameFilter, requests, startDateFilter, statusFilter]);

  function clearEnrollmentFilters() {
    setNameFilter('');
    setStatusFilter('All');
    setDepartmentFilter('All');
    setStartDateFilter('');
    setEndDateFilter('');
  }

  return (
    <section className="module-page">
      <PageHeader
        title="Enrollment Requests"
        description="Review and manage biometric and RFID enrollment requests."
      />
      <EnrollmentFilterRow
        endDateFilter={endDateFilter}
        departmentFilter={departmentFilter}
        departments={departmentOptions}
        nameFilter={nameFilter}
        onClear={clearEnrollmentFilters}
        onEndDateChange={setEndDateFilter}
        onDepartmentChange={setDepartmentFilter}
        onNameChange={setNameFilter}
        onStartDateChange={setStartDateFilter}
        onStatusChange={setStatusFilter}
        startDateFilter={startDateFilter}
        statusFilter={statusFilter}
      />
      <section className="module-panel" aria-labelledby="enrollment-table-title">
        <h2 id="enrollment-table-title">Enrollment Requests</h2>
        <div className="module-table-wrap">
          <table className="module-table has-actions enrollment-requests-table">
            <thead>
              <tr>
                <th>Request ID</th>
                <th>Name</th>
                <th>Employee ID</th>
                <th>Role</th>
                <th>Request Type</th>
                <th>Submitted</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td className="module-table-message" colSpan={8}>
                    Loading enrollment requests...
                  </td>
                </tr>
              ) : errorMessage ? (
                <tr>
                  <td className="module-table-message error" colSpan={8}>
                    {errorMessage}
                  </td>
                </tr>
              ) : filteredRequests.length === 0 ? (
                <tr>
                  <td className="module-table-message" colSpan={8}>
                    No enrollment requests found.
                  </td>
                </tr>
              ) : (
                filteredRequests.map((request) => {
                  const isUpdating = updatingRequestId === request.id;
                  const isPending = request.status === 'Pending';

                  return (
                    <tr key={request.id}>
                      <td>{request.request_code}</td>
                      <td>
                        <strong className="module-cell-text">{request.full_name}</strong>
                      </td>
                      <td>{request.employee_id}</td>
                      <td>{request.department}</td>
                      <td>{request.request_type}</td>
                      <td>{formatSubmittedDate(request.submitted_at, dateTimeSettings)}</td>
                      <td>
                        <span className={`module-status ${statusTone(request.status)}`}>
                          {request.status}
                        </span>
                      </td>
                      <td>
                        <span className="table-actions">
                          <button
                            className="tiny-action approve"
                            type="button"
                            aria-label="Approve"
                            disabled={!isPending || isUpdating}
                            onClick={() => void updateEnrollmentStatus(request.id, 'Approved')}
                          >
                            <Check size={14} />
                          </button>
                          <button
                            className="tiny-action reject"
                            type="button"
                            aria-label="Reject"
                            disabled={!isPending || isUpdating}
                            onClick={() => void updateEnrollmentStatus(request.id, 'Rejected')}
                          >
                            <X size={14} />
                          </button>
                          <button
                            className="tiny-view"
                            onClick={() => setSelectedRequest(request)}
                            type="button"
                          >
                            View
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="enrollment-pagination-row">
          <span>
            Showing {filteredRequests.length === 0 ? 0 : 1} to {filteredRequests.length} entries
          </span>
          <span className="module-pagination-controls">
            <button className="active" type="button">
              1
            </button>
            <button type="button">2</button>
            <button type="button">3</button>
            <button type="button">&gt;</button>
          </span>
        </div>
      </section>

      {selectedRequest ? (
        <div className="request-drawer-backdrop" onMouseDown={() => setSelectedRequest(null)}>
          <aside
            aria-labelledby="request-drawer-title"
            aria-modal="true"
            className="request-drawer"
            onMouseDown={(event) => event.stopPropagation()}
            role="dialog"
          >
            <header className="request-drawer-header">
              <div>
                <h2 id="request-drawer-title">View User Request</h2>
                <p>Review the details of the selected user request.</p>
              </div>
              <button
                aria-label="Close request details"
                onClick={() => setSelectedRequest(null)}
                type="button"
              >
                <X size={22} />
              </button>
            </header>

            <section className="request-drawer-section">
              <h3>
                <span>1</span> Request Details
              </h3>
              <dl className="request-detail-list">
                <div>
                  <dt>Request ID</dt>
                  <dd>{selectedRequest.request_code}</dd>
                </div>
                <div>
                  <dt>Request Type</dt>
                  <dd>{selectedRequest.request_type}</dd>
                </div>
                <div>
                  <dt>Submitted On</dt>
                  <dd>{formatSubmittedDate(selectedRequest.submitted_at, dateTimeSettings)}</dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>
                    <span className={`request-status ${statusTone(selectedRequest.status)}`}>
                      {selectedRequest.status}
                    </span>
                  </dd>
                </div>
              </dl>
            </section>

            <section className="request-drawer-section">
              <h3>
                <span>2</span> User Information
              </h3>
              <div className="request-user-summary">
                <div className="request-user-avatar" aria-hidden="true">
                  {getInitials(selectedRequest.full_name)}
                </div>
                <dl className="request-detail-list">
                  <div>
                    <dt>Name</dt>
                    <dd>{selectedRequest.full_name}</dd>
                  </div>
                  <div>
                    <dt>Employee ID</dt>
                    <dd>{selectedRequest.employee_id}</dd>
                  </div>
                  <div>
                    <dt>Email</dt>
                    <dd>{selectedRequest.email || 'N/A'}</dd>
                  </div>
                  <div>
                    <dt>Department</dt>
                    <dd>{selectedRequest.department}</dd>
                  </div>
                  <div>
                    <dt>Phone</dt>
                    <dd>{selectedRequest.phone || 'N/A'}</dd>
                  </div>
                </dl>
              </div>
            </section>

            <section className="request-drawer-section">
              <h3>
                <span>3</span> Access &amp; Device Details
              </h3>
              <dl className="request-detail-list">
                <div>
                  <dt>RFID Number</dt>
                  <dd>{selectedRequest.rfid_uid || 'Pending capture'}</dd>
                </div>
                <div>
                  <dt>Biometric Status</dt>
                  <dd>{selectedRequest.fingerprint_template ? 'Submitted' : 'Pending'}</dd>
                </div>
                <div>
                  <dt>Access Status</dt>
                  <dd>{selectedRequest.status === 'Approved' ? 'Active' : 'Pending approval'}</dd>
                </div>
              </dl>
            </section>

            <section className="request-drawer-section">
              <h3>
                <span>4</span> Registration Summary
              </h3>
              <div className="request-registration-grid">
                <div>
                  <strong>Biometric</strong>
                  <small>{selectedRequest.fingerprint_template ? 'Submitted' : 'Pending'}</small>
                </div>
                <div>
                  <strong>RFID</strong>
                  <small>{selectedRequest.rfid_uid ? 'Captured' : 'Pending'}</small>
                </div>
                <div>
                  <strong>Request</strong>
                  <small>{selectedRequest.request_type}</small>
                </div>
                <div>
                  <strong>Account</strong>
                  <small>{selectedRequest.status}</small>
                </div>
              </div>
              {selectedRequest.rejection_reason ? (
                <p className="request-rejection-reason">
                  Rejection reason: {selectedRequest.rejection_reason}
                </p>
              ) : null}
            </section>

            <footer className="request-drawer-actions">
              <button onClick={() => setSelectedRequest(null)} type="button">
                Close
              </button>
              <button
                className="reject-request-button"
                disabled={
                  selectedRequest.status !== 'Pending' || updatingRequestId === selectedRequest.id
                }
                onClick={() => void updateEnrollmentStatus(selectedRequest.id, 'Rejected')}
                type="button"
              >
                Reject Request
              </button>
              <button
                className="approve-request-button"
                disabled={
                  selectedRequest.status !== 'Pending' || updatingRequestId === selectedRequest.id
                }
                onClick={() => void updateEnrollmentStatus(selectedRequest.id, 'Approved')}
                type="button"
              >
                Approve Request
              </button>
            </footer>
          </aside>
        </div>
      ) : null}
    </section>
  );
}

export function DeviceManagementPage() {
  return (
    <section className="module-page">
      <div className="module-header-row">
        <PageHeader
          title="Device Management"
          description="Monitor and manage all RFID and biometric devices."
        />
        <button className="dark-action-button">+ Add New User</button>
      </div>
      <MetricCards
        cards={[
          { label: 'Total Devices', value: '24', tone: 'purple', Icon: Monitor },
          { label: 'Online', value: '18', tone: 'green', Icon: UsersRound },
          { label: 'Offline', value: '4', tone: 'red', Icon: Archive },
          { label: 'Maintenance', value: '2', tone: 'amber', Icon: AlertTriangle },
        ]}
      />
      <ModuleTable
        title="Device List"
        columns={[
          'Device ID',
          'Device Name',
          'Type',
          'Location',
          'IP Address',
          'Status',
          'Last Sync',
        ]}
        rows={deviceRows}
        withActions
      />
    </section>
  );
}

const REPORT_TYPES = [
  'Attendance Summary',
  'Access Request Summary',
  'User Summary',
  'Auto-Deactivated Accounts',
] as const;

type ReportType = (typeof REPORT_TYPES)[number];

const REPORT_STATUS_OPTIONS: Record<ReportType, string[]> = {
  'Attendance Summary': ['Present', 'Late', 'Clocked Out', 'Absent'],
  'Access Request Summary': ['Pending', 'Approved', 'Rejected'],
  'User Summary': ['Active', 'Disabled'],
  'Auto-Deactivated Accounts': [],
};

type GeneratedReport = {
  created_at: string;
  generated_by: string | null;
  id: number;
  report_name: string;
  report_type: string;
};

type ReportData = {
  columns: string[];
  rows: string[][];
};

const REPORTS_PAGE_SIZE = 10;

type DepartmentSummaryRow = {
  department: string | null;
  total: number;
};

type AttendanceTrendPoint = {
  absent: number;
  date: string;
  late: number;
  present: number;
};

function formatTrendDayLabel(value: string) {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(date);
}

function niceMax(value: number) {
  if (value <= 0) return 5;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / magnitude) * magnitude;
}

function AttendanceTrendChart({ trend }: { trend: AttendanceTrendPoint[] }) {
  const width = 640;
  const height = 220;
  const paddingLeft = 36;
  const paddingRight = 16;
  const paddingTop = 16;
  const paddingBottom = 28;
  const plotWidth = width - paddingLeft - paddingRight;
  const plotHeight = height - paddingTop - paddingBottom;

  const maxValue = niceMax(
    Math.max(1, ...trend.flatMap((point) => [point.present, point.late, point.absent])),
  );
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => Math.round(maxValue * fraction));

  const xFor = (index: number) =>
    trend.length > 1 ? paddingLeft + (plotWidth * index) / (trend.length - 1) : paddingLeft;
  const yFor = (value: number) => paddingTop + plotHeight - (plotHeight * value) / maxValue;

  const buildPath = (key: 'present' | 'late' | 'absent') =>
    trend
      .map((point, index) => `${index === 0 ? 'M' : 'L'} ${xFor(index)} ${yFor(point[key])}`)
      .join(' ');

  return (
    <div className="attendance-trend-chart">
      <svg
        role="img"
        aria-label="Attendance trend over the last 7 days"
        viewBox={`0 0 ${width} ${height}`}
      >
        {yTicks.map((tick) => (
          <g key={tick}>
            <line
              x1={paddingLeft}
              x2={width - paddingRight}
              y1={yFor(tick)}
              y2={yFor(tick)}
              className="attendance-trend-gridline"
            />
            <text
              x={paddingLeft - 8}
              y={yFor(tick)}
              className="attendance-trend-axis-label"
              textAnchor="end"
            >
              {tick}
            </text>
          </g>
        ))}
        {trend.map((point, index) => (
          <text
            key={point.date}
            x={xFor(index)}
            y={height - 6}
            className="attendance-trend-axis-label"
            textAnchor="middle"
          >
            {formatTrendDayLabel(point.date)}
          </text>
        ))}
        <path d={buildPath('present')} className="attendance-trend-line present" fill="none" />
        <path d={buildPath('late')} className="attendance-trend-line late" fill="none" />
        <path d={buildPath('absent')} className="attendance-trend-line absent" fill="none" />
      </svg>
      <ul className="attendance-trend-legend">
        <li className="present">Present</li>
        <li className="late">Late</li>
        <li className="absent">Absent</li>
      </ul>
    </div>
  );
}

function ReportPreviewModal({
  data,
  onClose,
  reportName,
}: {
  data: ReportData;
  onClose: () => void;
  reportName: string;
}) {
  return (
    <div className="report-preview-backdrop" role="presentation" onClick={onClose}>
      <section
        aria-labelledby="report-preview-title"
        className="report-preview-modal"
        role="dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <h2 id="report-preview-title">{reportName}</h2>
          <button aria-label="Close preview" onClick={onClose} type="button">
            <X size={18} />
          </button>
        </header>
        <div className="report-preview-table-wrap">
          <table className="module-table">
            <thead>
              <tr>
                {data.columns.map((column) => (
                  <th key={column}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.length === 0 ? (
                <tr>
                  <td className="module-table-message" colSpan={data.columns.length}>
                    No records match this report.
                  </td>
                </tr>
              ) : (
                data.rows.map((row) => (
                  <tr key={row.join('-')}>
                    {row.map((cell, index) => (
                      <td key={`${cell}-${index}`}>{cell}</td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

type ReportFieldErrors = {
  search?: string;
  date?: string;
};

function validateReportSearchField(value: string): string | undefined {
  if (!value) return undefined;
  if (!value.trim()) {
    return 'Search cannot contain only spaces.';
  }

  if (/\d/.test(value)) {
    return /^[A-Z]{3}\d{4}$/.test(value)
      ? undefined
      : 'Invalid ID or name format. (e.g. "EMP1234" or "John Doe").';
  }

  if (!/^[\p{L} ]+$/u.test(value)) {
    return 'Name may contain letters and spaces only.';
  }

  return undefined;
}

function validateReportDateField(value: string): string | undefined {
  if (!value) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return 'Please enter a valid date in YYYY-MM-DD format.';
  }
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return 'Please enter a valid date.';
  }
  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return 'Please enter a valid date.';
  }
  const today = new Date();
  const todayYear = today.getFullYear();
  const todayMonth = today.getMonth() + 1;
  const todayDay = today.getDate();
  const todayFormatted = `${todayYear}-${String(todayMonth).padStart(2, '0')}-${String(todayDay).padStart(2, '0')}`;
  if (value > todayFormatted) {
    return 'Date cannot be in the future.';
  }
  return undefined;
}

export function ReportsPage() {
  const { session } = useAuth();
  const dateTimeSettings = useDateTimeSettings();
  const [activeTab, setActiveTab] = useState<'reports' | 'audit'>('reports');
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [reportType, setReportType] = useState<ReportType>('Attendance Summary');
  const [dateFilter, setDateFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchFilter, setSearchFilter] = useState('');
  const [fieldErrors, setFieldErrors] = useState<ReportFieldErrors>({});
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dateDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [appliedReportFilters, setAppliedReportFilters] = useState({
    date: '',
    department: '',
    status: '',
    search: '',
  });
  const [generatedReports, setGeneratedReports] = useState<GeneratedReport[]>([]);
  const [isLoadingReports, setIsLoadingReports] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generateError, setGenerateError] = useState('');
  const [previewReport, setPreviewReport] = useState<{ data: ReportData; name: string } | null>(
    null,
  );
  const [busyReportId, setBusyReportId] = useState<number | null>(null);
  const [reportsCurrentPage, setReportsCurrentPage] = useState(1);
  const [reportsPagination, setReportsPagination] = useState<AuditLogPagination>({
    page: 1,
    pageSize: REPORTS_PAGE_SIZE,
    totalPages: 1,
    totalRecords: 0,
  });
  const [departmentSummary, setDepartmentSummary] = useState<DepartmentSummaryRow[]>([]);
  const [attendanceTrend, setAttendanceTrend] = useState<AttendanceTrendPoint[]>([]);

  useEffect(() => {
    if (!session?.accessToken) return;

    const controller = new AbortController();
    void fetch(`${API_BASE_URL}/users`, {
      headers: { Authorization: `Bearer ${session.accessToken}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as UserRecord[] | null;
        if (response.ok && Array.isArray(data)) setUsers(data.filter((user) => !user.is_archived));
      })
      .catch(() => {
        // The report remains available if the role summary cannot be refreshed.
      });

    return () => controller.abort();
  }, [session?.accessToken]);

  const departmentOptions = useMemo(() => {
    const departments = new Set<string>();
    users.forEach((user) => {
      if (user.department) departments.add(user.department);
    });
    return Array.from(departments).sort();
  }, [users]);

  const fetchGeneratedReports = async (
    page: number,
    filters: { date: string; department: string; status: string; search: string },
  ) => {
    if (!session?.accessToken) return;

    setIsLoadingReports(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(REPORTS_PAGE_SIZE),
      });
      if (filters.search) params.set('search', filters.search);
      if (filters.date) params.set('date', filters.date);
      if (filters.department) params.set('department', filters.department);
      if (filters.status) params.set('status', filters.status);
      const response = await fetch(`${API_BASE_URL}/reports?${params.toString()}`, {
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      const data = (await response.json().catch(() => null)) as {
        data: GeneratedReport[];
        pagination: AuditLogPagination;
      } | null;
      if (response.ok && data) {
        setGeneratedReports(data.data);
        setReportsPagination(data.pagination);
      }
    } catch {
      // The Recent Reports table remains empty if it cannot be refreshed.
    } finally {
      setIsLoadingReports(false);
    }
  };

  useEffect(() => {
    void Promise.resolve().then(() =>
      fetchGeneratedReports(reportsCurrentPage, appliedReportFilters),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.accessToken, reportsCurrentPage, appliedReportFilters]);

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
      if (dateDebounceRef.current) clearTimeout(dateDebounceRef.current);
    };
  }, []);

  const handleSearchChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    setSearchFilter(value);

    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }

    const immediateError = validateReportSearchField(value);
    if (!immediateError) {
      setFieldErrors((prev) => ({ ...prev, search: undefined }));
    } else {
      searchDebounceRef.current = setTimeout(() => {
        setFieldErrors((prev) => ({ ...prev, search: immediateError }));
      }, 400);
    }
  };

  const handleSearchBlur = () => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }
    const error = validateReportSearchField(searchFilter);
    setFieldErrors((prev) => ({ ...prev, search: error }));
  };

  const handleDateChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    const isBadInput = event.target.validity?.badInput;
    setDateFilter(value);

    if (dateDebounceRef.current) {
      clearTimeout(dateDebounceRef.current);
    }

    const immediateError = isBadInput
      ? 'Please enter a valid date.'
      : validateReportDateField(value);
    if (!immediateError) {
      setFieldErrors((prev) => ({ ...prev, date: undefined }));
    } else {
      dateDebounceRef.current = setTimeout(() => {
        setFieldErrors((prev) => ({ ...prev, date: immediateError }));
      }, 400);
    }
  };

  const handleDateBlur = (event: React.FocusEvent<HTMLInputElement>) => {
    if (dateDebounceRef.current) {
      clearTimeout(dateDebounceRef.current);
    }
    const isBadInput = event.target.validity?.badInput;
    const error = isBadInput ? 'Please enter a valid date.' : validateReportDateField(dateFilter);
    setFieldErrors((prev) => ({ ...prev, date: error }));
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      onFilterReports();
    }
  };

  const onFilterReports = () => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    if (dateDebounceRef.current) clearTimeout(dateDebounceRef.current);

    const searchError = validateReportSearchField(searchFilter);
    const dateError = validateReportDateField(dateFilter);

    setFieldErrors({
      search: searchError,
      date: dateError,
    });

    if (searchError || dateError) {
      return;
    }

    setAppliedReportFilters({
      date: dateFilter,
      department: departmentFilter,
      status: statusFilter,
      search: searchFilter,
    });
    setReportsCurrentPage(1);
  };

  const reportRows = useMemo(
    () =>
      generatedReports.map((report) => [
        report.report_name,
        report.report_type,
        report.generated_by || 'System',
        formatAuditTimestamp(report.created_at, dateTimeSettings),
      ]),
    [generatedReports, dateTimeSettings],
  );

  const onGenerateReport = async () => {
    if (!session?.accessToken) return;

    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    if (dateDebounceRef.current) clearTimeout(dateDebounceRef.current);

    const searchError = validateReportSearchField(searchFilter);
    const dateError = validateReportDateField(dateFilter);

    if (searchError || dateError) {
      setFieldErrors({
        search: searchError,
        date: dateError,
      });
      return;
    }

    setIsGenerating(true);
    setGenerateError('');
    try {
      const reportName = `${reportType} – ${dateFilter || 'All Dates'}`;
      const response = await fetch(`${API_BASE_URL}/reports`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          reportName,
          reportType,
          parameters: {
            date: dateFilter,
            department: departmentFilter,
            status: statusFilter,
            search: searchFilter,
          },
        }),
      });

      if (!response.ok) {
        throw new Error('Unable to generate report.');
      }

      if (reportsCurrentPage === 1) {
        await fetchGeneratedReports(1, appliedReportFilters);
      } else {
        setReportsCurrentPage(1);
      }
    } catch (error) {
      setGenerateError(error instanceof Error ? error.message : 'Unable to generate report.');
    } finally {
      setIsGenerating(false);
    }
  };

  const fetchReportData = async (reportId: number) => {
    if (!session?.accessToken) return null;

    const response = await fetch(`${API_BASE_URL}/reports/${reportId}/data`, {
      headers: { Authorization: `Bearer ${session.accessToken}` },
    });
    const data = (await response.json().catch(() => null)) as
      | (ReportData & { reportName: string })
      | null;

    if (!response.ok || !data) return null;
    return data;
  };

  const onView = async (report: GeneratedReport) => {
    setBusyReportId(report.id);
    try {
      const data = await fetchReportData(report.id);
      if (data) setPreviewReport({ data, name: data.reportName });
    } finally {
      setBusyReportId(null);
    }
  };

  const onDownload = async (report: GeneratedReport, format: 'csv' | 'pdf') => {
    setBusyReportId(report.id);
    try {
      const data = await fetchReportData(report.id);
      if (!data) return;

      const blob = new Blob(
        [
          format === 'csv'
            ? buildCsv(data.columns, data.rows)
            : buildPdf(data.reportName, data.columns, data.rows, dateTimeSettings),
        ],
        { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/pdf' },
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${data.reportName.replace(/[^\w-]+/g, '_')}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
    } finally {
      setBusyReportId(null);
    }
  };

  useEffect(() => {
    if (!session?.accessToken) return;

    const controller = new AbortController();
    const isValidDate = !validateReportDateField(dateFilter);
    const params = dateFilter && isValidDate ? `?date=${dateFilter}` : '';

    void fetch(`${API_BASE_URL}/reports/summary${params}`, {
      headers: { Authorization: `Bearer ${session.accessToken}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as {
          departments: DepartmentSummaryRow[];
          trend: AttendanceTrendPoint[];
        } | null;

        if (response.ok && data) {
          setDepartmentSummary(data.departments);
          setAttendanceTrend(data.trend);
        }
      })
      .catch(() => {
        // The summary panels remain empty if they cannot be refreshed.
      });

    return () => controller.abort();
  }, [session?.accessToken, dateFilter]);

  const departmentTotal = useMemo(
    () => departmentSummary.reduce((sum, row) => sum + row.total, 0),
    [departmentSummary],
  );

  return (
    <section className="module-page">
      <PageHeader
        title={activeTab === 'reports' ? 'Reports' : 'Audit Logs'}
        description={
          activeTab === 'reports'
            ? 'View attendance reports, access logs, and system audit records.'
            : 'Track all system activities and changes.'
        }
      />
      <div className="reports-tabs" role="tablist" aria-label="Reports and audit sections">
        <button
          aria-selected={activeTab === 'reports'}
          className={activeTab === 'reports' ? 'active' : ''}
          onClick={() => setActiveTab('reports')}
          role="tab"
          type="button"
        >
          Reports
        </button>
        <button
          aria-selected={activeTab === 'audit'}
          className={activeTab === 'audit' ? 'active' : ''}
          onClick={() => setActiveTab('audit')}
          role="tab"
          type="button"
        >
          Audit
        </button>
      </div>
      {activeTab === 'reports' ? (
        <>
          <div className="module-filter-row report-filter-row">
            <div className="report-filter-field">
              <select
                aria-label="Report Type"
                id="report-type-filter"
                onChange={(event) => {
                  setReportType(event.target.value as ReportType);
                  setStatusFilter('');
                }}
                value={reportType}
              >
                {REPORT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>
            <div className="report-filter-field">
              <input
                aria-describedby={fieldErrors.date ? 'report-date-error' : undefined}
                aria-invalid={Boolean(fieldErrors.date)}
                aria-label="Date"
                id="report-date-filter"
                onBlur={handleDateBlur}
                onChange={handleDateChange}
                onKeyDown={handleKeyDown}
                type="date"
                value={dateFilter}
              />
              {fieldErrors.date ? (
                <span
                  className="field-error"
                  id="report-date-error"
                  role="alert"
                  title={fieldErrors.date}
                >
                  {fieldErrors.date}
                </span>
              ) : null}
            </div>
            <div className="report-filter-field">
              <select
                aria-label="Department"
                id="report-department-filter"
                onChange={(event) => setDepartmentFilter(event.target.value)}
                value={departmentFilter}
              >
                <option value="">All Departments</option>
                {departmentOptions.map((department) => (
                  <option key={department} value={department}>
                    {department}
                  </option>
                ))}
              </select>
            </div>
            <div className="report-filter-field">
              <select
                aria-label="Status"
                disabled={REPORT_STATUS_OPTIONS[reportType].length === 0}
                id="report-status-filter"
                onChange={(event) => setStatusFilter(event.target.value)}
                value={statusFilter}
              >
                <option value="">All Status</option>
                {REPORT_STATUS_OPTIONS[reportType].map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>
            <div className="report-filter-field">
              <input
                aria-describedby={fieldErrors.search ? 'report-search-error' : undefined}
                aria-invalid={Boolean(fieldErrors.search)}
                aria-label="Search by name or ID"
                id="report-search-filter"
                onBlur={handleSearchBlur}
                onChange={handleSearchChange}
                onKeyDown={handleKeyDown}
                placeholder="Name or ID (e.g., EMP1234)..."
                type="search"
                value={searchFilter}
              />
              {fieldErrors.search ? (
                <span
                  className="field-error"
                  id="report-search-error"
                  role="alert"
                  title={fieldErrors.search}
                >
                  {fieldErrors.search}
                </span>
              ) : null}
            </div>
            <button className="filter-button" onClick={onFilterReports} type="button">
              Filter
              <Filter size={16} />
            </button>
            <button
              className="dark-action-button"
              disabled={isGenerating}
              onClick={() => void onGenerateReport()}
              type="button"
            >
              {isGenerating ? 'Generating…' : 'Generate Report'}
            </button>
          </div>
          {generateError ? <p className="form-error">{generateError}</p> : null}
          <div className="report-summary-grid">
            <section className="module-panel">
              <h2>
                Attendance Summary — Last 7 Days{dateFilter ? ` (through ${dateFilter})` : ''}
              </h2>
              {attendanceTrend.some((point) => point.present || point.late || point.absent) ? (
                <AttendanceTrendChart trend={attendanceTrend} />
              ) : (
                <p className="report-panel-empty">No attendance records in this range yet.</p>
              )}
            </section>
            <section className="module-panel role-summary">
              <h2>Department Summary</h2>
              <div className="donut-summary">Total {departmentTotal}</div>
              <ul>
                {departmentSummary.length > 0 ? (
                  departmentSummary.map((row) => (
                    <li key={row.department || 'Unassigned'}>
                      <span>{row.department || 'Unassigned'}</span>
                      <strong>
                        {departmentTotal
                          ? `${Math.round((row.total / departmentTotal) * 100)}%`
                          : '0%'}
                      </strong>
                    </li>
                  ))
                ) : (
                  <li>
                    <span>No department data available</span>
                    <strong>—</strong>
                  </li>
                )}
              </ul>
            </section>
          </div>
          <ModuleTable
            title="Recent Reports"
            columns={['Report Name', 'Report Type', 'Generated By', 'Generated On']}
            rows={reportRows}
            isLoading={isLoadingReports}
            emptyMessage="No reports have been generated yet."
            pagination={reportsPagination}
            onPageChange={setReportsCurrentPage}
            withActions
            actionsWidth={270}
            actionRenderer={(rowIndex) => {
              const report = generatedReports[rowIndex];
              if (!report) return null;
              const isBusy = busyReportId === report.id;

              return (
                <span className="table-actions">
                  <button
                    className="tiny-view report-action-button"
                    disabled={isBusy}
                    onClick={() => void onView(report)}
                    type="button"
                  >
                    <Eye size={14} />
                    View
                  </button>
                  <button
                    className="tiny-view report-action-button"
                    disabled={isBusy}
                    onClick={() => void onDownload(report, 'csv')}
                    type="button"
                  >
                    <Download size={14} />
                    CSV
                  </button>
                  <button
                    className="tiny-view report-action-button"
                    disabled={isBusy}
                    onClick={() => void onDownload(report, 'pdf')}
                    type="button"
                  >
                    <Download size={14} />
                    PDF
                  </button>
                </span>
              );
            }}
          />
          {previewReport ? (
            <ReportPreviewModal
              data={previewReport.data}
              onClose={() => setPreviewReport(null)}
              reportName={previewReport.name}
            />
          ) : null}
        </>
      ) : (
        <AuditLogsPage embedded />
      )}
    </section>
  );
}

function formatAuditTimestamp(value: string, settings: DateTimeSettings) {
  return formatDateTime(value, settings);
}

function escapeCsvValue(value: string) {
  const normalized = value.replace(/"/g, '""');
  return /[",\n]/.test(normalized) ? `"${normalized}"` : normalized;
}

function buildCsv(header: string[], rows: string[][]) {
  const content = [header.join(','), ...rows.map((row) => row.map(escapeCsvValue).join(','))].join(
    '\n',
  );
  return content;
}

function buildPdf(title: string, header: string[], rows: string[][], settings: DateTimeSettings) {
  const lines = [
    title,
    `Generated ${formatDateTime(new Date(), settings)}`,
    '',
    header.join(' | '),
    ...rows.map((row) => row.join(' | ')),
  ];

  const escapePdfText = (value: string) => value.replace(/([\\()])/g, '\\$1');
  const content = lines
    .map((line, index) => `BT /F1 10 Tf 50 ${760 - index * 12} Td (${escapePdfText(line)}) Tj ET`)
    .join('\n');

  const contentBytes = new TextEncoder().encode(content).length;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${contentBytes} >>\nstream\n${content}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];

  for (const object of objects) {
    offsets.push(pdf.length);
    pdf += object;
  }

  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';

  for (let index = 1; index <= objects.length; index += 1) {
    pdf += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }

  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  return pdf;
}

export function AuditLogsPage({ embedded = false }: { embedded?: boolean }) {
  const { session } = useAuth();
  const dateTimeSettings = useDateTimeSettings();
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [isLoading, setIsLoading] = useState(Boolean(session?.accessToken));
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [appliedFilters, setAppliedFilters] = useState({
    action: '',
    dateFrom: '',
    dateTo: '',
    module: '',
    search: '',
  });
  const [currentPage, setCurrentPage] = useState(1);
  const [pagination, setPagination] = useState<AuditLogPagination>({
    page: 1,
    pageSize: AUDIT_LOGS_PAGE_SIZE,
    totalPages: 1,
    totalRecords: 0,
  });

  useEffect(() => {
    const handle = setTimeout(() => {
      setCurrentPage(1);
      setAppliedFilters((previous) => ({ ...previous, search: searchInput }));
    }, 300);

    return () => clearTimeout(handle);
  }, [searchInput]);

  const onFilterFieldChange = (
    field: 'action' | 'dateFrom' | 'dateTo' | 'module',
    value: string,
  ) => {
    setCurrentPage(1);
    setAppliedFilters((previous) => ({ ...previous, [field]: value }));
  };

  useEffect(() => {
    const accessToken = session?.accessToken;

    if (!accessToken) {
      return;
    }

    const controller = new AbortController();

    async function loadAuditLogs() {
      setIsLoading(true);
      setErrorMessage(null);

      try {
        const params = new URLSearchParams();

        if (appliedFilters.search) {
          params.set('search', appliedFilters.search);
        }

        if (appliedFilters.module) {
          params.set('module', appliedFilters.module);
        }

        if (appliedFilters.action) {
          params.set('action', appliedFilters.action);
        }

        if (appliedFilters.dateFrom) {
          params.set('dateFrom', appliedFilters.dateFrom);
        }

        if (appliedFilters.dateTo) {
          params.set('dateTo', appliedFilters.dateTo);
        }

        params.set('page', String(currentPage));
        params.set('pageSize', String(AUDIT_LOGS_PAGE_SIZE));

        const response = await fetch(`${API_BASE_URL}/audit-logs?${params.toString()}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error('Unable to load audit logs.');
        }

        const data = (await response.json()) as {
          data: AuditLogRecord[];
          pagination: AuditLogPagination;
        };
        setAuditLogs(data.data);
        setPagination(data.pagination);
      } catch (error) {
        if ((error as Error).name === 'AbortError') {
          return;
        }

        setErrorMessage('Unable to load audit logs right now.');
      } finally {
        setIsLoading(false);
      }
    }

    void loadAuditLogs();

    return () => controller.abort();
  }, [appliedFilters, currentPage, session?.accessToken]);

  const [moduleOptions, setModuleOptions] = useState<string[]>([]);
  const [actionOptions, setActionOptions] = useState<string[]>([]);

  useEffect(() => {
    const accessToken = session?.accessToken;

    if (!accessToken) {
      return;
    }

    const controller = new AbortController();

    void fetch(`${API_BASE_URL}/audit-logs/options`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as {
          actions: string[];
          modules: string[];
        } | null;

        if (response.ok && data) {
          setModuleOptions(data.modules);
          setActionOptions(data.actions);
        }
      })
      .catch(() => {
        // Filter dropdowns remain empty if options cannot be loaded.
      });

    return () => controller.abort();
  }, [session?.accessToken]);

  const tableRows = useMemo(
    () =>
      auditLogs.map((log) => [
        formatAuditTimestamp(log.created_at, dateTimeSettings),
        log.admin_name || 'System',
        log.action,
        log.module,
        log.details || '—',
      ]),
    [auditLogs, dateTimeSettings],
  );

  const onClearFilters = () => {
    setSearchInput('');
    setCurrentPage(1);
    setAppliedFilters({
      action: '',
      dateFrom: '',
      dateTo: '',
      module: '',
      search: '',
    });
  };

  const auditHeader = ['Date & Time', 'User', 'Action', 'Module', 'Details', 'IP Address'];

  const onExport = (format: 'csv' | 'pdf') => {
    const blob = new Blob(
      [
        format === 'csv'
          ? buildCsv(auditHeader, tableRows)
          : buildPdf('EINGRESS Audit Logs', auditHeader, tableRows, dateTimeSettings),
      ],
      { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/pdf' },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `audit-logs.${format}`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="module-page">
      {!embedded ? (
        <PageHeader title="Audit Logs" description="Track all system activities and changes." />
      ) : null}
      <div className="module-filter-row enrollment-filter-row">
        <input
          aria-label="Search audit logs"
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder="Search by action, module, or details"
          type="search"
          value={searchInput}
        />
        <select
          aria-label="Filter by action"
          onChange={(event) => onFilterFieldChange('action', event.target.value)}
          value={appliedFilters.action}
        >
          <option value="">All Actions</option>
          {actionOptions.map((action) => (
            <option key={action} value={action}>
              {action}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by module"
          onChange={(event) => onFilterFieldChange('module', event.target.value)}
          value={appliedFilters.module}
        >
          <option value="">All Modules</option>
          {moduleOptions.map((module) => (
            <option key={module} value={module}>
              {module}
            </option>
          ))}
        </select>
        <input
          aria-label="Filter start date"
          onChange={(event) => onFilterFieldChange('dateFrom', event.target.value)}
          type="date"
          value={appliedFilters.dateFrom}
        />
        <input
          aria-label="Filter end date"
          onChange={(event) => onFilterFieldChange('dateTo', event.target.value)}
          type="date"
          value={appliedFilters.dateTo}
        />
        <button className="filter-button" onClick={onClearFilters} type="button">
          Clear
        </button>
      </div>
      <div
        className="module-filter-row"
        style={{ marginTop: '12px', gridTemplateColumns: 'repeat(2, max-content)' }}
      >
        <button className="dark-action-button" onClick={() => onExport('csv')} type="button">
          Export CSV
          <Download size={16} />
        </button>
        <button className="dark-action-button" onClick={() => onExport('pdf')} type="button">
          Export PDF
          <Download size={16} />
        </button>
      </div>
      <ModuleTable
        emptyMessage="No audit logs match the selected criteria."
        errorMessage={errorMessage ?? undefined}
        isLoading={isLoading}
        title="Audit Logs"
        columns={['Date & Time', 'User', 'Action', 'Module', 'Details']}
        rows={tableRows}
        pagination={pagination}
        onPageChange={setCurrentPage}
      />
    </section>
  );
}

const MAX_DEPARTMENT_NAME_LENGTH = 120;
const MAX_ROLE_NAME_LENGTH = 120;

function validateDepartmentName(
  rawName: string,
  departments: Department[],
  ignoreId?: string,
): string | undefined {
  const name = rawName.trim().replace(/\s+/g, ' ');

  if (!name) return 'Department name is required.';
  if (name.length > MAX_DEPARTMENT_NAME_LENGTH) {
    return `Department name must be ${MAX_DEPARTMENT_NAME_LENGTH} characters or fewer.`;
  }
  if (
    departments.some(
      (department) =>
        department.id !== ignoreId && department.name.toLowerCase() === name.toLowerCase(),
    )
  ) {
    return 'That department already exists.';
  }

  return undefined;
}

function sortDepartments(departments: Department[]) {
  return [...departments].sort((departmentA, departmentB) =>
    departmentA.name.localeCompare(departmentB.name, undefined, { sensitivity: 'base' }),
  );
}

function validateRoleName(rawName: string, roles: Role[], ignoreId?: string): string | undefined {
  const name = rawName.trim().replace(/\s+/g, ' ');

  if (!name) return 'Role name is required.';
  if (name.length > MAX_ROLE_NAME_LENGTH) {
    return `Role name must be ${MAX_ROLE_NAME_LENGTH} characters or fewer.`;
  }
  if (
    roles.some((role) => role.id !== ignoreId && role.name.toLowerCase() === name.toLowerCase())
  ) {
    return 'That role already exists.';
  }

  return undefined;
}

function validateRfidCode(rawCode: string): string | undefined {
  const code = rawCode.trim();

  if (!code) return undefined;
  if (!/^\d+$/.test(code)) return 'Only numeric values are permitted.';
  if (code.length < 8 || code.length > 14) return 'RFID Code must be between 8 and 14 digits.';

  return undefined;
}

function validateUserIdPrefix(
  rawPrefix: string,
  roles: Role[],
  ignoreId?: string,
): string | undefined {
  const prefix = rawPrefix.trim();

  if (!prefix) return 'User ID prefix is required.';
  if (!/^[A-Za-z]{3}$/.test(prefix)) {
    return 'User ID prefix must be exactly 3 letters (A-Z), with no spaces, numbers or symbols.';
  }
  if (
    roles.some(
      (role) => role.id !== ignoreId && role.user_id_prefix?.toUpperCase() === prefix.toUpperCase(),
    )
  ) {
    return 'That User ID prefix is already used by another role.';
  }

  return undefined;
}

function sortRoles(roles: Role[]) {
  return [...roles].sort((roleA, roleB) =>
    roleA.name.localeCompare(roleB.name, undefined, { sensitivity: 'base' }),
  );
}

function normalizeSettingsForCompare(value: SystemSettings): SystemSettings {
  return {
    ...value,
    auto_deactivation_applicable_roles: [...value.auto_deactivation_applicable_roles].sort(),
  };
}

export function SettingsPage() {
  const { session, updateAdminName, extendSession } = useAuth();
  const [activeTab, setActiveTab] = useState<'general' | 'security' | 'organization'>('general');
  const [settings, setSettings] = useState<SystemSettings>(DEFAULT_SYSTEM_SETTINGS);
  const [lastSavedSettings, setLastSavedSettings] =
    useState<SystemSettings>(DEFAULT_SYSTEM_SETTINGS);
  const [profile, setProfile] = useState<AdminSettingsProfile | null>(null);
  const [totalUsers, setTotalUsers] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<'success' | 'error'>('success');
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editedName, setEditedName] = useState('');
  const [profileError, setProfileError] = useState('');
  const [profileMessage, setProfileMessage] = useState('');
  const [isVerifyRfidOpen, setIsVerifyRfidOpen] = useState(false);
  const [verifyRfidInput, setVerifyRfidInput] = useState('');
  const [verifyRfidError, setVerifyRfidError] = useState('');
  const [verifyRfidStep, setVerifyRfidStep] = useState<'idle' | 'saving' | 'success' | 'error'>(
    'idle',
  );
  const [verifySuccessCountdown, setVerifySuccessCountdown] = useState(5);
  const isSavingProfile = verifyRfidStep === 'saving';
  const [isChangeRfidOpen, setIsChangeRfidOpen] = useState(false);
  const [changeRfidInput, setChangeRfidInput] = useState('');
  const [changeRfidError, setChangeRfidError] = useState('');
  const [isChangingRfid, setIsChangingRfid] = useState(false);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [newDepartment, setNewDepartment] = useState('');
  const [departmentSearch, setDepartmentSearch] = useState('');
  const [departmentStatusFilter, setDepartmentStatusFilter] = useState<
    'All' | 'Active' | 'Inactive'
  >('All');
  const [editingDepartmentId, setEditingDepartmentId] = useState<string | null>(null);
  const [editingDepartmentName, setEditingDepartmentName] = useState('');
  const [departmentError, setDepartmentError] = useState('');
  const [departmentMessage, setDepartmentMessage] = useState('');
  const [pendingDepartmentAction, setPendingDepartmentAction] = useState<DepartmentAction | null>(
    null,
  );
  const [roles, setRoles] = useState<Role[]>([]);
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [assignedUsersSearch, setAssignedUsersSearch] = useState('');
  const [newRole, setNewRole] = useState('');
  const [newRolePrefix, setNewRolePrefix] = useState('');
  const [editingRolePrefix, setEditingRolePrefix] = useState('');
  const [roleSearch, setRoleSearch] = useState('');
  const [roleStatusFilter, setRoleStatusFilter] = useState<'All' | 'Active' | 'Inactive'>('All');
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [editingRoleName, setEditingRoleName] = useState('');
  const [roleError, setRoleError] = useState('');
  const [roleMessage, setRoleMessage] = useState('');
  const [pendingRoleAction, setPendingRoleAction] = useState<RoleAction | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    type: 'department' | 'role';
    id: number;
    name: string;
    userCount?: number;
  } | null>(null);
  const [isDeletingTarget, setIsDeletingTarget] = useState(false);
  const [deleteModalError, setDeleteModalError] = useState('');
  const [verifyTarget, setVerifyTarget] = useState<
    'profile' | 'organization' | 'department' | 'role'
  >('profile');

  useEffect(() => {
    if (verifyRfidStep !== 'success') return;

    const intervalId = window.setInterval(() => {
      setVerifySuccessCountdown((current) => {
        if (current <= 1) {
          window.clearInterval(intervalId);
          setIsVerifyRfidOpen(false);
          setVerifyRfidStep('idle');
          return 5;
        }

        return current - 1;
      });
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [verifyRfidStep]);

  useEffect(() => {
    if (!session?.accessToken) return;

    const controller = new AbortController();
    const headers = { Authorization: `Bearer ${session.accessToken}` };

    void Promise.all([
      fetch(`${API_BASE_URL}/settings`, { headers, signal: controller.signal }),
      fetch(`${API_BASE_URL}/auth/me`, { headers, signal: controller.signal }),
      fetch(`${API_BASE_URL}/users`, { headers, signal: controller.signal }),
    ])
      .then(async ([settingsResponse, profileResponse, usersResponse]) => {
        const settingsData = (await settingsResponse
          .json()
          .catch(() => null)) as SystemSettings | null;
        const profileData = (await profileResponse
          .json()
          .catch(() => null)) as AdminSettingsProfile | null;
        const usersData = (await usersResponse.json().catch(() => null)) as UserRecord[] | null;

        if (settingsResponse.ok && settingsData) {
          const merged = { ...DEFAULT_SYSTEM_SETTINGS, ...settingsData };
          merged.max_failed_attempts = Number(merged.max_failed_attempts) || 5;
          merged.lockout_duration_minutes = Number(merged.lockout_duration_minutes) || 30;
          merged.reset_failed_attempts_after_minutes =
            Number(merged.reset_failed_attempts_after_minutes) || 15;
          merged.auto_deactivation_duration_days =
            Number(merged.auto_deactivation_duration_days) || 7;
          merged.session_timeout_minutes = Number(merged.session_timeout_minutes) || 30;
          merged.idle_timeout_warning_minutes = Number(merged.idle_timeout_warning_minutes) || 5;
          setSettings(merged);
          setLastSavedSettings(merged);
        }
        if (profileResponse.ok && profileData) setProfile(profileData);
        if (usersResponse.ok && Array.isArray(usersData)) {
          setUsers(usersData);
          setTotalUsers(usersData.filter((user) => !user.is_archived).length);
        }
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return;
        }

        setMessageTone('error');
        setMessage('Unable to load all settings. Please try again.');
      });

    return () => controller.abort();
  }, [session?.accessToken]);

  const refreshOrganizationUsersAndRoles = useCallback(async () => {
    if (!session?.accessToken) return;

    const headers = { Authorization: `Bearer ${session.accessToken}` };
    try {
      const [deptRes, rolesRes, usersRes] = await Promise.all([
        fetch(`${API_BASE_URL}/departments`, { headers }),
        fetch(`${API_BASE_URL}/roles`, { headers }),
        fetch(`${API_BASE_URL}/users`, { headers }),
      ]);

      if (deptRes.ok) {
        const deptData = (await deptRes.json().catch(() => null)) as Department[] | null;
        if (Array.isArray(deptData)) {
          setDepartments(deptData);
        }
      }

      if (rolesRes.ok) {
        const rolesData = (await rolesRes.json().catch(() => null)) as Role[] | null;
        if (Array.isArray(rolesData)) {
          setRoles(rolesData);
        }
      }

      if (usersRes.ok) {
        const usersData = (await usersRes.json().catch(() => null)) as UserRecord[] | null;
        if (Array.isArray(usersData)) {
          setUsers(usersData);
          setTotalUsers(usersData.filter((user) => !user.is_archived).length);
        }
      }
    } catch {
      // Ignore background refresh errors
    }
  }, [session]);

  useEffect(() => {
    if (activeTab !== 'organization' || !session?.accessToken) return;

    const controller = new AbortController();
    const headers = { Authorization: `Bearer ${session.accessToken}` };

    void Promise.all([
      fetch(`${API_BASE_URL}/departments`, { headers, signal: controller.signal }),
      fetch(`${API_BASE_URL}/roles`, { headers, signal: controller.signal }),
      fetch(`${API_BASE_URL}/users`, { headers, signal: controller.signal }),
    ])
      .then(async ([deptResponse, rolesResponse, usersResponse]) => {
        const deptData = (await deptResponse.json().catch(() => null)) as Department[] | null;
        const rolesData = (await rolesResponse.json().catch(() => null)) as Role[] | null;
        const usersData = (await usersResponse.json().catch(() => null)) as UserRecord[] | null;

        if (deptResponse.ok && Array.isArray(deptData)) {
          setDepartments(deptData);
        } else {
          setDepartmentError('Unable to load departments.');
        }

        if (rolesResponse.ok && Array.isArray(rolesData)) {
          setRoles(rolesData);
        } else {
          setRoleError('Unable to load roles.');
        }

        if (usersResponse.ok && Array.isArray(usersData)) {
          setUsers(usersData);
          setTotalUsers(usersData.filter((user) => !user.is_archived).length);
        }
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;

        setDepartmentError('Unable to load departments.');
        setRoleError('Unable to load roles.');
      });

    const intervalId = window.setInterval(() => {
      void refreshOrganizationUsersAndRoles();
    }, 2500);

    return () => {
      controller.abort();
      window.clearInterval(intervalId);
    };
  }, [activeTab, session?.accessToken, refreshOrganizationUsersAndRoles]);

  useEffect(() => {
    if (!session?.accessToken) return;

    let socket: WebSocket | null = null;
    let shouldReconnect = true;
    let reconnectTimeoutId: number | null = null;

    function handleRealtimeUpdate() {
      void refreshOrganizationUsersAndRoles();
    }

    function connectSocket() {
      socket = new WebSocket(WS_BASE_URL);

      socket.addEventListener('message', (event) => {
        try {
          const message = JSON.parse(event.data as string) as { type?: string };
          if (
            message.type === 'users:changed' ||
            message.type === 'roles:changed' ||
            message.type === 'departments:changed' ||
            message.type === 'activity:event' ||
            message.type === 'notification:created' ||
            message.type === 'enrollment:reviewed'
          ) {
            handleRealtimeUpdate();
          }
        } catch {
          // Ignore non-json
        }
      });

      socket.addEventListener('close', () => {
        if (!shouldReconnect) return;
        reconnectTimeoutId = window.setTimeout(connectSocket, 2000);
      });
    }

    connectSocket();

    window.addEventListener('users:changed', handleRealtimeUpdate);
    window.addEventListener('roles:changed', handleRealtimeUpdate);
    window.addEventListener('departments:changed', handleRealtimeUpdate);

    return () => {
      shouldReconnect = false;
      if (reconnectTimeoutId) window.clearTimeout(reconnectTimeoutId);
      socket?.close();
      window.removeEventListener('users:changed', handleRealtimeUpdate);
      window.removeEventListener('roles:changed', handleRealtimeUpdate);
      window.removeEventListener('departments:changed', handleRealtimeUpdate);
    };
  }, [session?.accessToken, refreshOrganizationUsersAndRoles]);

  const updateSetting = <K extends keyof SystemSettings>(key: K, value: SystemSettings[K]) => {
    setMessage('');
    setSettings((current) => ({ ...current, [key]: value }));
  };

  const handleNumericSettingChange = (
    key: keyof SystemSettings,
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const raw = event.target.value;
    const cleaned = raw.replace(/^0+/, '');
    event.target.value = cleaned;
    if (cleaned === '') {
      updateSetting(key, '' as unknown as SystemSettings[typeof key]);
      return;
    }
    updateSetting(key, Number(cleaned) as unknown as SystemSettings[typeof key]);
  };

  const handleNumericSettingKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === '0') {
      const input = event.currentTarget;
      if (
        input.value === '' ||
        (input.selectionStart === 0 && input.selectionEnd === input.value.length)
      ) {
        event.preventDefault();
      }
    }
  };

  const handleNumericSettingBlur = (key: keyof SystemSettings, min = 1) => {
    const current = Number(settings[key]);
    if (!current || current < min) {
      updateSetting(key, min as unknown as SystemSettings[typeof key]);
    } else {
      updateSetting(key, Math.floor(current) as unknown as SystemSettings[typeof key]);
    }
  };

  const getNumericDisplayValue = (val: number | string | undefined): string | number => {
    if (val === undefined || val === null || val === '') return '';
    const str = String(val).replace(/^0+/, '');
    if (str === '') return '';
    const num = Number(str);
    return Number.isNaN(num) ? '' : num;
  };

  const toggleApplicableRole = (role: string, checked: boolean) => {
    setMessage('');
    setSettings((current) => ({
      ...current,
      auto_deactivation_applicable_roles: checked
        ? [...current.auto_deactivation_applicable_roles, role]
        : current.auto_deactivation_applicable_roles.filter((existing) => existing !== role),
    }));
  };

  const isDirty =
    JSON.stringify(normalizeSettingsForCompare(settings)) !==
    JSON.stringify(normalizeSettingsForCompare(lastSavedSettings));

  async function saveSettings() {
    if (!session?.accessToken) return;

    if (settings.idle_timeout_warning_minutes >= settings.session_timeout_minutes) {
      setMessageTone('error');
      setMessage('Idle Timeout Warning must be less than Session Timeout.');
      return;
    }

    try {
      setIsSaving(true);
      setMessage('');
      const response = await fetch(`${API_BASE_URL}/settings`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          timeZone: settings.time_zone,
          dateFormat: settings.date_format,
          timeFormat: settings.time_format,
          sessionTimeoutMinutes: settings.session_timeout_minutes,
          firstDayOfWeek: settings.first_day_of_week,
          maxFailedAttempts: settings.max_failed_attempts,
          lockoutDurationMinutes: settings.lockout_duration_minutes,
          resetFailedAttemptsAfterMinutes: settings.reset_failed_attempts_after_minutes,
          lockoutEnabled: settings.lockout_enabled,
          idleTimeoutWarningMinutes: settings.idle_timeout_warning_minutes,
          autoLogoutEnabled: settings.auto_logout_enabled,
          keepMeLoggedIn: settings.keep_me_logged_in,
          adminRfidEnabled: settings.admin_rfid_enabled,
          autoDeactivationEnabled: settings.auto_deactivation_enabled,
          autoDeactivationDurationDays: settings.auto_deactivation_duration_days,
          autoDeactivationApplicableRoles: settings.auto_deactivation_applicable_roles,
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | (SystemSettings & { lifecycleRun?: { ran: boolean; deactivatedCount: number } | null })
        | { error?: string }
        | null;

      if (!response.ok || !data || 'error' in data) {
        throw new Error(data && 'error' in data ? data.error : 'Unable to save settings.');
      }

      const { lifecycleRun, ...settingsData } = data as SystemSettings & {
        lifecycleRun?: { ran: boolean; deactivatedCount: number } | null;
      };
      const merged = { ...DEFAULT_SYSTEM_SETTINGS, ...settingsData };
      merged.max_failed_attempts = Number(merged.max_failed_attempts) || 5;
      merged.lockout_duration_minutes = Number(merged.lockout_duration_minutes) || 30;
      merged.reset_failed_attempts_after_minutes =
        Number(merged.reset_failed_attempts_after_minutes) || 15;
      merged.auto_deactivation_duration_days = Number(merged.auto_deactivation_duration_days) || 7;
      merged.session_timeout_minutes = Number(merged.session_timeout_minutes) || 30;
      merged.idle_timeout_warning_minutes = Number(merged.idle_timeout_warning_minutes) || 5;
      setSettings(merged);
      setLastSavedSettings(merged);
      setDateTimeSettings(merged);
      setSecuritySettings(merged);
      setMessageTone('success');
      setMessage(
        lifecycleRun?.ran && lifecycleRun.deactivatedCount > 0
          ? `Settings saved successfully. Account lifecycle policy applied: ${lifecycleRun.deactivatedCount} account(s) deactivated.`
          : 'Settings saved successfully.',
      );
    } catch (error) {
      setMessageTone('error');
      setMessage(error instanceof Error ? error.message : 'Unable to save settings.');
    } finally {
      setIsSaving(false);
    }
  }

  function startEditingProfile() {
    setEditedName(profile?.name ?? session?.adminName ?? '');
    setProfileError('');
    setProfileMessage('');
    setIsEditingProfile(true);
  }

  function openVerifyRfidModal(
    target: 'profile' | 'organization' | 'department' | 'role' = 'profile',
  ) {
    if (target === 'profile' && !editedName.trim()) {
      setProfileError('Admin name is required.');
      return;
    }
    setVerifyTarget(target);
    setVerifyRfidInput('');
    setVerifyRfidError('');
    setVerifyRfidStep('idle');
    setIsVerifyRfidOpen(true);
  }

  function closeVerifyRfidModal() {
    setIsVerifyRfidOpen(false);
    setVerifyRfidStep('idle');
    setVerifyRfidInput('');
    setVerifyRfidError('');
  }

  function retryVerifyRfid() {
    setVerifyRfidInput('');
    setVerifyRfidError('');
    setVerifyRfidStep('idle');
  }

  async function submitProfileNameChange() {
    if (!session?.accessToken) return;

    if (!verifyRfidInput.trim()) {
      setVerifyRfidError('Please scan or enter your RFID card.');
      return;
    }

    setVerifyRfidStep('saving');
    setVerifyRfidError('');

    try {
      const response = await fetch(`${API_BASE_URL}/auth/me`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: editedName.trim(), rfidCode: verifyRfidInput.trim() }),
      });
      const data = (await response.json().catch(() => null)) as
        | AdminSettingsProfile
        | { error?: string }
        | null;

      if (!response.ok || !isAdminSettingsProfile(data)) {
        const errorMessage =
          data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
            ? data.error
            : 'Unable to update admin name.';
        throw new Error(errorMessage);
      }

      setProfile(data);
      updateAdminName(data.name);
      setIsEditingProfile(false);
      setProfileMessage('Admin name updated successfully.');
      setVerifySuccessCountdown(5);
      setVerifyRfidStep('success');
    } catch (error) {
      setVerifyRfidError(error instanceof Error ? error.message : 'Unable to update admin name.');
      setVerifyRfidStep('error');
    }
  }

  async function submitDepartmentChange() {
    if (!session?.accessToken || !pendingDepartmentAction) return;

    if (!verifyRfidInput.trim()) {
      setVerifyRfidError('Please scan or enter your RFID card.');
      return;
    }
    setVerifyRfidStep('saving');
    setVerifyRfidError('');

    const action = pendingDepartmentAction;
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      'Content-Type': 'application/json',
    };

    try {
      const verifyResponse = await fetch(`${API_BASE_URL}/auth/me/verify-rfid`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ rfidCode: verifyRfidInput.trim() }),
      });
      const verifyData = (await verifyResponse.json().catch(() => null)) as {
        verified?: boolean;
        error?: string;
      } | null;

      if (!verifyResponse.ok || !verifyData?.verified) {
        throw new Error(verifyData?.error ?? 'RFID verification failed.');
      }

      const response =
        action.kind === 'add'
          ? await fetch(`${API_BASE_URL}/departments`, {
              method: 'POST',
              headers,
              body: JSON.stringify({ name: action.name }),
            })
          : await fetch(`${API_BASE_URL}/departments/${action.id}`, {
              method: 'PATCH',
              headers,
              body: JSON.stringify(
                action.kind === 'rename'
                  ? { name: action.name }
                  : { isActive: action.isActive, confirm: action.confirm },
              ),
            });
      const data = (await response.json().catch(() => null)) as
        | (Department & { error?: string })
        | { error?: string; requiresConfirmation?: boolean }
        | null;

      if (!response.ok || !data || !('id' in data)) {
        if (
          action.kind === 'status' &&
          data &&
          'requiresConfirmation' in data &&
          data.requiresConfirmation
        ) {
          setPendingDepartmentAction({ ...action, confirm: true });
        }

        throw new Error(
          data && 'error' in data && data.error ? data.error : 'Unable to save department.',
        );
      }

      const saved = data as Department;

      setDepartments((current) =>
        sortDepartments(
          action.kind === 'add'
            ? [...current, saved]
            : current.map((department) => (department.id === saved.id ? saved : department)),
        ),
      );
      setNewDepartment('');
      setEditingDepartmentId(null);
      setEditingDepartmentName('');
      setDepartmentError('');
      setDepartmentMessage(
        action.kind === 'add'
          ? 'Department added.'
          : action.kind === 'rename'
            ? 'Department renamed.'
            : saved.is_active
              ? 'Department activated.'
              : 'Department deactivated.',
      );
      setPendingDepartmentAction(null);
      setVerifySuccessCountdown(5);
      setVerifyRfidStep('success');
    } catch (error) {
      setVerifyRfidError(error instanceof Error ? error.message : 'Unable to save department.');
      setVerifyRfidStep('error');
    }
  }

  async function submitRoleChange() {
    if (!session?.accessToken || !pendingRoleAction) return;

    if (!verifyRfidInput.trim()) {
      setVerifyRfidError('Please scan or enter your RFID card.');
      return;
    }
    setVerifyRfidStep('saving');
    setVerifyRfidError('');

    const action = pendingRoleAction;
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      'Content-Type': 'application/json',
    };

    try {
      const verifyResponse = await fetch(`${API_BASE_URL}/auth/me/verify-rfid`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ rfidCode: verifyRfidInput.trim() }),
      });
      const verifyData = (await verifyResponse.json().catch(() => null)) as {
        verified?: boolean;
        error?: string;
      } | null;

      if (!verifyResponse.ok || !verifyData?.verified) {
        throw new Error(verifyData?.error ?? 'RFID verification failed.');
      }

      const response =
        action.kind === 'add'
          ? await fetch(`${API_BASE_URL}/roles`, {
              method: 'POST',
              headers,
              body: JSON.stringify({ name: action.name, userIdPrefix: action.userIdPrefix }),
            })
          : await fetch(`${API_BASE_URL}/roles/${action.id}`, {
              method: 'PATCH',
              headers,
              body: JSON.stringify(
                action.kind === 'rename'
                  ? { name: action.name, userIdPrefix: action.userIdPrefix }
                  : { isActive: action.isActive, confirm: action.confirm },
              ),
            });
      const data = (await response.json().catch(() => null)) as
        | (Role & { error?: string })
        | { error?: string; requiresConfirmation?: boolean }
        | null;

      if (!response.ok || !data || !('id' in data)) {
        if (
          action.kind === 'status' &&
          data &&
          'requiresConfirmation' in data &&
          data.requiresConfirmation
        ) {
          setPendingRoleAction({ ...action, confirm: true });
        }

        throw new Error(
          data && 'error' in data && data.error ? data.error : 'Unable to save role.',
        );
      }

      const saved = data as Role;

      setRoles((current) =>
        sortRoles(
          action.kind === 'add'
            ? [...current, saved]
            : current.map((role) => (role.id === saved.id ? saved : role)),
        ),
      );
      setNewRole('');
      setNewRolePrefix('');
      setEditingRoleId(null);
      setEditingRoleName('');
      setEditingRolePrefix('');
      setRoleError('');
      setRoleMessage(
        action.kind === 'add'
          ? 'Role added.'
          : action.kind === 'rename'
            ? 'Role updated.'
            : saved.is_active
              ? 'Role activated.'
              : 'Role deactivated.',
      );
      setPendingRoleAction(null);
      setVerifySuccessCountdown(5);
      setVerifyRfidStep('success');
    } catch (error) {
      setVerifyRfidError(error instanceof Error ? error.message : 'Unable to save role.');
      setVerifyRfidStep('error');
    }
  }

  function submitVerifiedChange() {
    if (verifyTarget === 'department') return submitDepartmentChange();
    if (verifyTarget === 'role') return submitRoleChange();

    return submitProfileNameChange();
  }

  const changeRfidValidationError = validateRfidCode(changeRfidInput);

  function openChangeRfidModal() {
    setChangeRfidInput('');
    setChangeRfidError('');
    setIsChangeRfidOpen(true);
  }

  async function submitRfidChange() {
    if (!session?.accessToken) return;

    if (!changeRfidInput.trim()) {
      setChangeRfidError('Please scan or enter the new RFID card.');
      return;
    }

    if (changeRfidValidationError) {
      return;
    }

    try {
      setIsChangingRfid(true);
      setChangeRfidError('');
      const response = await fetch(`${API_BASE_URL}/auth/me/rfid`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ rfidUid: changeRfidInput.trim() }),
      });
      const data = (await response.json().catch(() => null)) as
        | AdminSettingsProfile
        | { error?: string }
        | null;

      if (!response.ok || !isAdminSettingsProfile(data)) {
        const errorMessage =
          data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
            ? data.error
            : 'Unable to update RFID card.';
        throw new Error(errorMessage);
      }

      setProfile(data);
      setIsChangeRfidOpen(false);
      setProfileMessage('RFID card updated successfully.');
    } catch (error) {
      setChangeRfidError(error instanceof Error ? error.message : 'Unable to update RFID card.');
    } finally {
      setIsChangingRfid(false);
    }
  }

  function startDepartmentAction(action: DepartmentAction) {
    setDepartmentError('');
    setDepartmentMessage('');
    setPendingDepartmentAction(action);
    openVerifyRfidModal('department');
  }

  function addDepartment() {
    const error = validateDepartmentName(newDepartment, departments);

    if (error) {
      setDepartmentError(error);
      return;
    }

    startDepartmentAction({ kind: 'add', name: newDepartment.trim().replace(/\s+/g, ' ') });
  }

  function startRenamingDepartment(department: Department) {
    setEditingDepartmentId(department.id);
    setEditingDepartmentName(department.name);
    setDepartmentError('');
    setDepartmentMessage('');
  }

  function cancelRenamingDepartment() {
    setEditingDepartmentId(null);
    setEditingDepartmentName('');
    setDepartmentError('');
  }

  function saveDepartmentRename(department: Department) {
    const name = editingDepartmentName.trim().replace(/\s+/g, ' ');

    if (name === department.name) {
      cancelRenamingDepartment();
      return;
    }

    const error = validateDepartmentName(name, departments, department.id);

    if (error) {
      setDepartmentError(error);
      return;
    }

    startDepartmentAction({ kind: 'rename', id: department.id, name });
  }

  function toggleDepartmentStatus(department: Department) {
    if (
      department.is_active &&
      department.user_count > 0 &&
      !window.confirm(
        `${department.user_count} user(s) are assigned to ${department.name}. They will keep this department, but no new users can be assigned to it once it is inactive. Deactivate it?`,
      )
    ) {
      return;
    }

    startDepartmentAction({
      kind: 'status',
      id: department.id,
      isActive: !department.is_active,
      confirm: department.is_active,
    });
  }

  const visibleDepartments = departments.filter((department) => {
    const matchesSearch =
      !departmentSearch.trim() ||
      department.name.toLowerCase().includes(departmentSearch.trim().toLowerCase());
    const matchesStatus =
      departmentStatusFilter === 'All' ||
      (departmentStatusFilter === 'Active' ? department.is_active : !department.is_active);

    return matchesSearch && matchesStatus;
  });

  function startRoleAction(action: RoleAction) {
    setRoleError('');
    setRoleMessage('');
    setPendingRoleAction(action);
    openVerifyRfidModal('role');
  }

  function addRole() {
    const error = validateRoleName(newRole, roles) ?? validateUserIdPrefix(newRolePrefix, roles);

    if (error) {
      setRoleError(error);
      return;
    }

    startRoleAction({
      kind: 'add',
      name: newRole.trim().replace(/\s+/g, ' '),
      userIdPrefix: newRolePrefix.trim().toUpperCase(),
    });
  }

  function startRenamingRole(role: Role) {
    setEditingRoleId(role.id);
    setEditingRoleName(role.name);
    setEditingRolePrefix(role.user_id_prefix ?? '');
    setRoleError('');
    setRoleMessage('');
  }

  function cancelRenamingRole() {
    setEditingRoleId(null);
    setEditingRoleName('');
    setEditingRolePrefix('');
    setRoleError('');
  }

  function saveRoleRename(role: Role) {
    const name = editingRoleName.trim().replace(/\s+/g, ' ');
    const userIdPrefix = editingRolePrefix.trim().toUpperCase();

    if (name === role.name && userIdPrefix === (role.user_id_prefix ?? '')) {
      cancelRenamingRole();
      return;
    }

    const error =
      validateRoleName(name, roles, role.id) ?? validateUserIdPrefix(userIdPrefix, roles, role.id);

    if (error) {
      setRoleError(error);
      return;
    }

    startRoleAction({ kind: 'rename', id: role.id, name, userIdPrefix });
  }

  function toggleRoleStatus(role: Role) {
    if (
      role.is_active &&
      role.user_count > 0 &&
      !window.confirm(
        `${role.user_count} user(s) are assigned to ${role.name}. They will keep this role, but no new users can be assigned to it once it is inactive. Deactivate it?`,
      )
    ) {
      return;
    }

    startRoleAction({
      kind: 'status',
      id: role.id,
      isActive: !role.is_active,
      confirm: role.is_active,
    });
  }

  function promptDeleteDepartment(department: Department) {
    cancelRenamingDepartment();
    setDeleteModalError('');
    setDeleteTarget({
      type: 'department',
      id: Number(department.id),
      name: department.name,
      userCount: department.user_count,
    });
  }

  function promptDeleteRole(role: Role) {
    cancelRenamingRole();
    setDeleteModalError('');
    setDeleteTarget({
      type: 'role',
      id: Number(role.id),
      name: role.name,
      userCount: role.user_count,
    });
  }

  function closeDeleteModal() {
    if (isDeletingTarget) return;
    setDeleteTarget(null);
    setDeleteModalError('');
  }

  async function confirmDeleteTarget() {
    if (!deleteTarget || !session?.accessToken || isDeletingTarget) return;

    setIsDeletingTarget(true);
    setDeleteModalError('');

    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      'Content-Type': 'application/json',
    };

    try {
      const endpoint =
        deleteTarget.type === 'department'
          ? `${API_BASE_URL}/departments/${deleteTarget.id}`
          : `${API_BASE_URL}/roles/${deleteTarget.id}`;

      const response = await fetch(endpoint, {
        method: 'DELETE',
        headers,
      });

      const data = (await response.json().catch(() => null)) as {
        error?: string;
        message?: string;
      } | null;

      if (!response.ok) {
        throw new Error(data?.error || `Failed to delete ${deleteTarget.type}.`);
      }

      if (deleteTarget.type === 'department') {
        setDepartments((current) => current.filter((dept) => Number(dept.id) !== deleteTarget.id));
        setDepartmentError('');
        setDepartmentMessage(`Department "${deleteTarget.name}" was permanently deleted.`);
        window.dispatchEvent(new CustomEvent('departments:changed'));
      } else {
        setRoles((current) => current.filter((r) => Number(r.id) !== deleteTarget.id));
        if (selectedRoleId && Number(selectedRoleId) === deleteTarget.id) {
          setSelectedRoleId(null);
        }
        setRoleError('');
        setRoleMessage(`Role "${deleteTarget.name}" was permanently deleted.`);
        window.dispatchEvent(new CustomEvent('roles:changed'));
      }

      setDeleteTarget(null);
    } catch (error) {
      setDeleteModalError(
        error instanceof Error ? error.message : `Failed to delete ${deleteTarget.type}.`,
      );
    } finally {
      setIsDeletingTarget(false);
    }
  }

  const visibleRoles = roles.filter((role) => {
    const matchesSearch =
      !roleSearch.trim() || role.name.toLowerCase().includes(roleSearch.trim().toLowerCase());
    const matchesStatus =
      roleStatusFilter === 'All' ||
      (roleStatusFilter === 'Active' ? role.is_active : !role.is_active);

    return matchesSearch && matchesStatus;
  });

  const selectedRole = roles.find((role) => String(role.id) === String(selectedRoleId)) ?? null;

  const assignedUsersForSelectedRole = useMemo(() => {
    if (!selectedRole) return [];
    const targetRole = selectedRole.name.trim().toLowerCase();
    return users.filter(
      (user) => !user.is_archived && (user.role || '').trim().toLowerCase() === targetRole,
    );
  }, [users, selectedRole]);

  const filteredAssignedUsers = useMemo(() => {
    if (!assignedUsersSearch.trim()) return assignedUsersForSelectedRole;
    const term = assignedUsersSearch.trim().toLowerCase();
    return assignedUsersForSelectedRole.filter((user) => {
      const name = (
        user.last_name && user.first_name
          ? `${user.last_name}, ${user.first_name}`
          : user.full_name || ''
      ).toLowerCase();
      const empId = (user.employee_id || '').toLowerCase();
      const email = (user.email || '').toLowerCase();
      const dept = (user.department || '').toLowerCase();
      return (
        name.includes(term) || empId.includes(term) || email.includes(term) || dept.includes(term)
      );
    });
  }, [assignedUsersForSelectedRole, assignedUsersSearch]);

  function handleSelectRole(role: Role) {
    if (editingRoleId === role.id) return;
    if (selectedRoleId === role.id) {
      setSelectedRoleId(null);
      setAssignedUsersSearch('');
      return;
    }
    setSelectedRoleId(role.id);
    setAssignedUsersSearch('');
    setTimeout(() => {
      const el = document.getElementById('role-assigned-users');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }, 60);
  }

  return (
    <section className="module-page">
      <PageHeader title="Settings" description="Configure system preferences and parameters." />
      <div className="settings-tabs" role="tablist" aria-label="Settings sections">
        <button
          className={activeTab === 'general' ? 'active' : ''}
          onClick={() => setActiveTab('general')}
          role="tab"
          type="button"
        >
          General Settings
        </button>
        <button
          className={activeTab === 'security' ? 'active' : ''}
          onClick={() => setActiveTab('security')}
          role="tab"
          type="button"
        >
          System &amp; Security
        </button>
        <button
          className={activeTab === 'organization' ? 'active' : ''}
          onClick={() => setActiveTab('organization')}
          role="tab"
          type="button"
        >
          Organization Settings
        </button>
      </div>

      {activeTab === 'general' && (
        <div className="general-settings-grid">
          <section className="module-panel settings-card admin-profile-card">
            <h2>Admin Profile</h2>
            <div className="settings-fields">
              <label>
                Admin Name
                <input
                  disabled={!isEditingProfile}
                  onChange={(event) => setEditedName(event.target.value)}
                  value={
                    isEditingProfile
                      ? editedName
                      : (profile?.name ?? session?.adminName ?? 'Administrator')
                  }
                />
              </label>
              <label>
                Email
                <input disabled value={profile?.email ?? session?.email ?? ''} />
              </label>
              <label>
                Role
                <input disabled value={profile?.role ?? 'Administrator'} />
              </label>
              <div className="admin-profile-rfid-row">
                <label>
                  RFID Code
                  <input disabled value={profile?.rfidUid ?? '—'} />
                </label>
                <button
                  className="change-rfid-button"
                  disabled={isEditingProfile}
                  onClick={openChangeRfidModal}
                  type="button"
                >
                  Change RFID
                </button>
              </div>
            </div>
            {profileError ? (
              <p className="module-table-message error" role="alert">
                {profileError}
              </p>
            ) : null}
            {profileMessage ? <p className="module-table-message">{profileMessage}</p> : null}
            <div className="admin-profile-footer">
              <button
                className="admin-profile-edit-button"
                disabled={isSavingProfile}
                onClick={() =>
                  isEditingProfile ? openVerifyRfidModal('profile') : startEditingProfile()
                }
                type="button"
              >
                {isEditingProfile ? 'Save Changes' : 'Edit'}
              </button>
            </div>
          </section>
          <section className="module-panel settings-card system-info-card">
            <h2>System Information</h2>
            <dl>
              <div>
                <dt>System Version</dt>
                <dd>{settings.system_version}</dd>
              </div>
              <div>
                <dt>Database Status</dt>
                <dd className={settings.database_status === 'Connected' ? 'healthy' : 'unhealthy'}>
                  {settings.database_status}
                </dd>
              </div>
              <div>
                <dt>Last Backup</dt>
                <dd>
                  {settings.last_backup_at
                    ? formatAuditTimestamp(settings.last_backup_at, settings)
                    : 'Not available'}
                </dd>
              </div>
              <div>
                <dt>Total Users</dt>
                <dd>{totalUsers ?? '—'}</dd>
              </div>
            </dl>
          </section>
        </div>
      )}

      {activeTab === 'security' && (
        <div className="security-settings-stack">
          <section className="module-panel settings-card">
            <h2>Date &amp; Time Settings</h2>
            <p>Configure how dates and times are displayed across the system.</p>
            <div className="security-fields date-time-fields">
              <label>
                Date Format
                <select
                  value={settings.date_format}
                  onChange={(event) => updateSetting('date_format', event.target.value)}
                >
                  {withCurrentOption(DATE_FORMAT_OPTIONS, settings.date_format).map((option) => (
                    <option key={option}>{option}</option>
                  ))}
                </select>
              </label>
              <label>
                Time Format
                <select
                  value={settings.time_format}
                  onChange={(event) => updateSetting('time_format', event.target.value)}
                >
                  {withCurrentOption(TIME_FORMAT_OPTIONS, settings.time_format).map((option) => (
                    <option key={option}>{option}</option>
                  ))}
                </select>
              </label>
              <label>
                First Day of Week
                <select
                  value={settings.first_day_of_week}
                  onChange={(event) => updateSetting('first_day_of_week', event.target.value)}
                >
                  {withCurrentOption(FIRST_DAY_OF_WEEK_OPTIONS, settings.first_day_of_week).map(
                    (option) => (
                      <option key={option}>{option}</option>
                    ),
                  )}
                </select>
              </label>
              <label>
                Time Zone
                <select
                  value={settings.time_zone}
                  onChange={(event) => updateSetting('time_zone', event.target.value)}
                >
                  {withCurrentOption(TIME_ZONE_OPTIONS, settings.time_zone).map((option) => (
                    <option key={option}>{option}</option>
                  ))}
                </select>
              </label>
            </div>
          </section>
          <section className="module-panel settings-card">
            <h2>Account Lockout Policy</h2>
            <p>Define account lockout rules to prevent unauthorized access.</p>
            <div className="security-fields lockout-fields">
              <label>
                Maximum Failed Attempts
                <input
                  min="1"
                  type="number"
                  value={getNumericDisplayValue(settings.max_failed_attempts)}
                  onChange={(event) => handleNumericSettingChange('max_failed_attempts', event)}
                  onKeyDown={handleNumericSettingKeyDown}
                  onBlur={() => handleNumericSettingBlur('max_failed_attempts', 1)}
                />
              </label>
              <label>
                Lockout Duration (minutes)
                <input
                  min="1"
                  type="number"
                  value={getNumericDisplayValue(settings.lockout_duration_minutes)}
                  onChange={(event) =>
                    handleNumericSettingChange('lockout_duration_minutes', event)
                  }
                  onKeyDown={handleNumericSettingKeyDown}
                  onBlur={() => handleNumericSettingBlur('lockout_duration_minutes', 1)}
                />
              </label>
              <label>
                Reset Failed Attempts After (minutes)
                <input
                  min="1"
                  type="number"
                  value={getNumericDisplayValue(settings.reset_failed_attempts_after_minutes)}
                  onChange={(event) =>
                    handleNumericSettingChange('reset_failed_attempts_after_minutes', event)
                  }
                  onKeyDown={handleNumericSettingKeyDown}
                  onBlur={() => handleNumericSettingBlur('reset_failed_attempts_after_minutes', 1)}
                />
              </label>
              <label className="toggle-setting">
                <input
                  checked={settings.lockout_enabled}
                  onChange={(event) => updateSetting('lockout_enabled', event.target.checked)}
                  type="checkbox"
                />
                <span />
                Enable lockout policy
              </label>
            </div>
          </section>
          <section className="module-panel settings-card">
            <h2>Account Lifecycle</h2>
            <p>
              Automatically deactivate inactive accounts based on a configured duration and role.
            </p>
            <hr className="settings-card-divider" />
            <div className="lifecycle-toggle-field">
              <span className="lifecycle-toggle-label">Enable Automatic Account Deactivation</span>
              <label className="toggle-setting">
                <input
                  checked={settings.auto_deactivation_enabled}
                  onChange={(event) =>
                    updateSetting('auto_deactivation_enabled', event.target.checked)
                  }
                  type="checkbox"
                />
                <span />
                {settings.auto_deactivation_enabled ? 'Enabled' : 'Disabled'}
              </label>
            </div>
            <div className="security-fields lifecycle-fields">
              <div className="lifecycle-duration-field">
                <span className="lifecycle-duration-label">Auto-Deactivation Duration</span>
                <div className="lifecycle-duration-input-row">
                  <input
                    disabled={!settings.auto_deactivation_enabled}
                    min="1"
                    type="number"
                    value={getNumericDisplayValue(settings.auto_deactivation_duration_days)}
                    onChange={(event) =>
                      handleNumericSettingChange('auto_deactivation_duration_days', event)
                    }
                    onKeyDown={handleNumericSettingKeyDown}
                    onBlur={() => handleNumericSettingBlur('auto_deactivation_duration_days', 1)}
                  />
                  <span>Days</span>
                </div>
              </div>
              <div className="applicable-roles-field">
                <span className="applicable-roles-label">Applicable Roles</span>
                <div className="applicable-roles-options">
                  {LIFECYCLE_ROLE_OPTIONS.map((role) => (
                    <label className="role-checkbox" key={role}>
                      <input
                        checked={settings.auto_deactivation_applicable_roles.includes(role)}
                        disabled={!settings.auto_deactivation_enabled}
                        onChange={(event) => toggleApplicableRole(role, event.target.checked)}
                        type="checkbox"
                      />
                      <span>{role}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </section>
          <section className="module-panel settings-card">
            <h2>Session &amp; Timeout Settings</h2>
            <p>Configure user session and system timeout preferences.</p>
            <div className="security-fields session-fields">
              <label>
                Session Timeout (minutes)
                <input
                  min="1"
                  type="number"
                  value={getNumericDisplayValue(settings.session_timeout_minutes)}
                  onChange={(event) => handleNumericSettingChange('session_timeout_minutes', event)}
                  onKeyDown={handleNumericSettingKeyDown}
                  onBlur={() => handleNumericSettingBlur('session_timeout_minutes', 1)}
                />
              </label>
              <label>
                Idle Timeout Warning (minutes)
                <input
                  min="1"
                  type="number"
                  value={getNumericDisplayValue(settings.idle_timeout_warning_minutes)}
                  onChange={(event) =>
                    handleNumericSettingChange('idle_timeout_warning_minutes', event)
                  }
                  onKeyDown={handleNumericSettingKeyDown}
                  onBlur={() => handleNumericSettingBlur('idle_timeout_warning_minutes', 1)}
                />
              </label>
              <label className="toggle-setting">
                <input
                  checked={settings.auto_logout_enabled}
                  onChange={(event) => {
                    // Mutually exclusive with "Keep me logged in": exactly one is on.
                    updateSetting('auto_logout_enabled', event.target.checked);
                    updateSetting('keep_me_logged_in', !event.target.checked);
                  }}
                  type="checkbox"
                />
                <span />
                Enable auto logout
              </label>
              <label className="toggle-setting">
                <input
                  checked={settings.keep_me_logged_in}
                  onChange={(event) => {
                    updateSetting('keep_me_logged_in', event.target.checked);
                    updateSetting('auto_logout_enabled', !event.target.checked);
                  }}
                  type="checkbox"
                />
                <span />
                Keep me logged in
              </label>
            </div>
          </section>
          <section className="module-panel settings-card">
            <h2>RFID Authentication</h2>
            <p>Strengthen account security by requiring RFID authentication.</p>
            <label className="toggle-setting">
              <input
                checked={settings.admin_rfid_enabled}
                onChange={(event) => updateSetting('admin_rfid_enabled', event.target.checked)}
                type="checkbox"
              />
              <span />
              Administrator Enable RFID
            </label>
          </section>
          <section className="module-panel settings-card">
            <h2>Password</h2>
            <p>Update your account password regularly to keep your account secure.</p>
            <Link className="text-link change-password-link" to="/settings/change-password">
              Change Password
            </Link>
          </section>
        </div>
      )}

      {activeTab === 'organization' && (
        <div className="organization-stack">
          <section className="module-panel settings-card">
            <h2>Department Management</h2>
            <div className="organization-input-row">
              <label> Add Department </label>
              <input
                onChange={(e) => setNewDepartment(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addDepartment();
                  }
                }}
                placeholder="e.g. Human Resources"
                value={newDepartment}
              />

              <button className="organization-edit-button" onClick={addDepartment} type="button">
                Add
              </button>
            </div>

            <div className="enrollment-search-row">
              <input
                aria-label="Search departments"
                onChange={(e) => setDepartmentSearch(e.target.value)}
                placeholder="Search departments..."
                type="search"
                value={departmentSearch}
              />
              <select
                aria-label="Filter departments by status"
                onChange={(e) =>
                  setDepartmentStatusFilter(e.target.value as 'All' | 'Active' | 'Inactive')
                }
                value={departmentStatusFilter}
              >
                <option value="All">All Status</option>
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>

            {departmentError ? (
              <p className="module-table-message error" role="alert">
                {departmentError}
              </p>
            ) : null}
            {departmentMessage ? <p className="module-table-message">{departmentMessage}</p> : null}

            <div className="user-table-wrap">
              <table className="managed-table user-management-table">
                <thead>
                  <tr>
                    <th>Department</th>
                    <th>Users</th>
                    <th>Access Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>

                <tbody>
                  {visibleDepartments.length === 0 ? (
                    <tr>
                      <td colSpan={4}>
                        {departments.length === 0
                          ? 'No departments yet.'
                          : 'No departments match your search.'}
                      </td>
                    </tr>
                  ) : (
                    visibleDepartments.map((dept) => (
                      <tr key={dept.id}>
                        <td>
                          {editingDepartmentId === dept.id ? (
                            <input
                              aria-label={`Rename ${dept.name}`}
                              autoFocus
                              onChange={(e) => setEditingDepartmentName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  saveDepartmentRename(dept);
                                } else if (e.key === 'Escape') {
                                  cancelRenamingDepartment();
                                }
                              }}
                              value={editingDepartmentName}
                            />
                          ) : (
                            dept.name
                          )}
                        </td>
                        <td>{dept.user_count}</td>
                        <td>{dept.is_active ? 'Active' : 'Inactive'}</td>
                        <td>
                          <div className="user-row-actions">
                            {editingDepartmentId === dept.id ? (
                              <>
                                <button
                                  aria-label="Save department name"
                                  className="activate"
                                  onClick={() => saveDepartmentRename(dept)}
                                  title="Save"
                                  type="button"
                                >
                                  <Check size={16} />
                                </button>
                                <button
                                  aria-label="Cancel renaming"
                                  className="archive"
                                  onClick={cancelRenamingDepartment}
                                  title="Cancel"
                                  type="button"
                                >
                                  <X size={16} />
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  aria-label={`Rename ${dept.name}`}
                                  className="edit"
                                  data-tooltip="Rename"
                                  onClick={() => startRenamingDepartment(dept)}
                                  title="Rename"
                                  type="button"
                                >
                                  <Pencil size={16} />
                                </button>
                                <button
                                  aria-label={
                                    dept.is_active
                                      ? `Deactivate ${dept.name}`
                                      : `Activate ${dept.name}`
                                  }
                                  className={dept.is_active ? 'deactivate' : 'activate'}
                                  data-tooltip={dept.is_active ? 'Deactivate' : 'Activate'}
                                  onClick={() => toggleDepartmentStatus(dept)}
                                  title={dept.is_active ? 'Deactivate' : 'Activate'}
                                  type="button"
                                >
                                  <Power size={16} />
                                </button>
                                <button
                                  aria-label={`Delete ${dept.name}`}
                                  className="delete"
                                  data-tooltip="Delete"
                                  onClick={() => promptDeleteDepartment(dept)}
                                  title="Delete"
                                  type="button"
                                >
                                  <Trash2 size={16} />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="module-panel settings-card">
            <h2>Role Management</h2>
            <div className="organization-input-row">
              <label> Add Role </label>
              <input
                onChange={(e) => setNewRole(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addRole();
                  }
                }}
                placeholder="e.g. Employee"
                value={newRole}
              />
              <input
                aria-label="User ID prefix"
                maxLength={10}
                onChange={(e) => setNewRolePrefix(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addRole();
                  }
                }}
                placeholder="User ID prefix, e.g. EMP"
                value={newRolePrefix}
              />

              <button className="organization-edit-button" onClick={addRole} type="button">
                Add
              </button>
            </div>

            <div className="enrollment-search-row">
              <input
                aria-label="Search roles"
                onChange={(e) => setRoleSearch(e.target.value)}
                placeholder="Search roles..."
                type="search"
                value={roleSearch}
              />
              <select
                aria-label="Filter roles by status"
                onChange={(e) =>
                  setRoleStatusFilter(e.target.value as 'All' | 'Active' | 'Inactive')
                }
                value={roleStatusFilter}
              >
                <option value="All">All Status</option>
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>

            {roleError ? (
              <p className="module-table-message error" role="alert">
                {roleError}
              </p>
            ) : null}
            {roleMessage ? <p className="module-table-message">{roleMessage}</p> : null}

            <div className="user-table-wrap">
              <table className="managed-table user-management-table role-management-table">
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>User ID Prefix</th>
                    <th>Users</th>
                    <th>Access Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>

                <tbody>
                  {visibleRoles.length === 0 ? (
                    <tr>
                      <td colSpan={5}>
                        {roles.length === 0 ? 'No roles yet.' : 'No roles match your search.'}
                      </td>
                    </tr>
                  ) : (
                    visibleRoles.map((role) => {
                      const isSelected = selectedRole?.id === role.id;
                      return (
                        <tr
                          key={role.id}
                          className={`role-row ${isSelected ? 'selected-role-row' : ''}`}
                          data-testid={`role-row-${role.name.toLowerCase().replace(/\s+/g, '-')}`}
                          onClick={() => handleSelectRole(role)}
                        >
                          <td>
                            {editingRoleId === role.id ? (
                              <input
                                aria-label={`Rename ${role.name}`}
                                autoFocus
                                onChange={(e) => setEditingRoleName(e.target.value)}
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    saveRoleRename(role);
                                  } else if (e.key === 'Escape') {
                                    cancelRenamingRole();
                                  }
                                }}
                                value={editingRoleName}
                              />
                            ) : (
                              role.name
                            )}
                          </td>
                          <td>
                            {editingRoleId === role.id ? (
                              <input
                                aria-label={`User ID prefix for ${role.name}`}
                                maxLength={10}
                                onChange={(e) => setEditingRolePrefix(e.target.value.toUpperCase())}
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    saveRoleRename(role);
                                  } else if (e.key === 'Escape') {
                                    cancelRenamingRole();
                                  }
                                }}
                                placeholder="e.g. EMP"
                                value={editingRolePrefix}
                              />
                            ) : (
                              (role.user_id_prefix ?? 'Not set')
                            )}
                          </td>
                          <td>{role.user_count}</td>
                          <td>{role.is_active ? 'Active' : 'Inactive'}</td>
                          <td onClick={(e) => e.stopPropagation()}>
                            <div className="user-row-actions">
                              {editingRoleId === role.id ? (
                                <>
                                  <button
                                    aria-label="Save role"
                                    className="activate"
                                    onClick={() => saveRoleRename(role)}
                                    title="Save"
                                    type="button"
                                  >
                                    <Check size={16} />
                                  </button>
                                  <button
                                    aria-label="Cancel renaming"
                                    className="archive"
                                    onClick={cancelRenamingRole}
                                    title="Cancel"
                                    type="button"
                                  >
                                    <X size={16} />
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    aria-label={`View users assigned to ${role.name}`}
                                    className={`view-users ${isSelected ? 'active' : ''}`}
                                    data-tooltip={
                                      isSelected ? 'Hide Assigned Users' : 'View Assigned Users'
                                    }
                                    onClick={() => handleSelectRole(role)}
                                    title={
                                      isSelected ? 'Hide Assigned Users' : 'View Assigned Users'
                                    }
                                    type="button"
                                  >
                                    <Users size={16} />
                                  </button>
                                  <button
                                    aria-label={`Edit ${role.name}`}
                                    className="edit"
                                    data-tooltip="Edit"
                                    onClick={() => startRenamingRole(role)}
                                    title="Edit"
                                    type="button"
                                  >
                                    <Pencil size={16} />
                                  </button>
                                  <button
                                    aria-label={
                                      role.is_active
                                        ? `Deactivate ${role.name}`
                                        : `Activate ${role.name}`
                                    }
                                    className={role.is_active ? 'deactivate' : 'activate'}
                                    data-tooltip={role.is_active ? 'Deactivate' : 'Activate'}
                                    onClick={() => toggleRoleStatus(role)}
                                    title={role.is_active ? 'Deactivate' : 'Activate'}
                                    type="button"
                                  >
                                    <Power size={16} />
                                  </button>
                                  <button
                                    aria-label={`Delete ${role.name}`}
                                    className="delete"
                                    data-tooltip="Delete"
                                    onClick={() => promptDeleteRole(role)}
                                    title="Delete"
                                    type="button"
                                  >
                                    <Trash2 size={16} />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {selectedRole ? (
              <div
                className="role-assigned-users-container"
                data-testid="role-assigned-users"
                id="role-assigned-users"
              >
                <div className="role-assigned-users-header">
                  <div>
                    <div className="role-assigned-title-row">
                      <h3>
                        Assigned Users:{' '}
                        <span className="highlight-role-name">{selectedRole.name}</span>
                      </h3>
                      <span
                        className={`role-assigned-status-badge ${selectedRole.is_active ? 'active' : 'inactive'}`}
                      >
                        {selectedRole.is_active ? 'Active' : 'Inactive'}
                      </span>
                      <span className="role-assigned-count-badge">
                        {assignedUsersForSelectedRole.length}{' '}
                        {assignedUsersForSelectedRole.length === 1 ? 'user' : 'users'}
                      </span>
                    </div>
                    <p className="role-assigned-subtitle">
                      Accurate real-time record of all users currently assigned to{' '}
                      <strong>{selectedRole.name}</strong>.
                    </p>
                  </div>
                  <div className="role-assigned-controls">
                    <input
                      aria-label="Filter assigned users"
                      className="role-assigned-search"
                      onChange={(e) => setAssignedUsersSearch(e.target.value)}
                      placeholder="Filter assigned users..."
                      type="search"
                      value={assignedUsersSearch}
                    />
                    <button
                      aria-label="Close assigned users view"
                      className="close-assigned-button"
                      onClick={() => setSelectedRoleId(null)}
                      type="button"
                    >
                      <X size={16} /> Close
                    </button>
                  </div>
                </div>

                <div className="user-table-wrap">
                  <table className="managed-table user-management-table assigned-users-table">
                    <thead>
                      <tr>
                        <th>User</th>
                        <th>User ID</th>
                        <th>Department</th>
                        <th>Access Status</th>
                        <th>Biometric Status</th>
                        <th>RFID</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredAssignedUsers.length === 0 ? (
                        <tr>
                          <td className="module-table-message" colSpan={6}>
                            {assignedUsersForSelectedRole.length === 0
                              ? `No users are currently assigned to the "${selectedRole.name}" role.`
                              : 'No assigned users match your filter.'}
                          </td>
                        </tr>
                      ) : (
                        filteredAssignedUsers.map((user, idx) => (
                          <tr key={user.id}>
                            <td>
                              <span className="managed-user-cell">
                                <span className={`managed-avatar ${getAvatarTone(idx)}`}>
                                  {getInitials(
                                    user.full_name ||
                                      `${user.first_name ?? ''} ${user.last_name ?? ''}`,
                                  )}
                                </span>
                                <span>
                                  <strong>
                                    {user.last_name && user.first_name
                                      ? `${user.last_name}, ${user.first_name}`
                                      : user.full_name}
                                  </strong>
                                  <small>{user.email || 'N/A'}</small>
                                </span>
                              </span>
                            </td>
                            <td>
                              <span className="user-id-code">{user.employee_id}</span>
                            </td>
                            <td>{user.department || '—'}</td>
                            <td>
                              <span
                                className={`user-status-pill ${user.is_active ? 'success' : 'danger'}`}
                              >
                                {attendanceStatusIcon(user.is_active ? 'Active' : 'Disabled')}
                                {user.is_active ? 'Active' : 'Disabled'}
                              </span>
                            </td>
                            <td>
                              <span
                                className={`user-status-pill ${user.fingerprint_id ? 'success' : 'danger'}`}
                              >
                                {attendanceStatusIcon(
                                  user.fingerprint_id ? 'Registered' : 'Missing',
                                )}
                                {user.fingerprint_id ? 'Registered' : 'Missing'}
                              </span>
                            </td>
                            <td>
                              <span className="rfid-code">{user.rfid_uid || '—'}</span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="role-selection-prompt">
                <Users size={18} />
                <span>Select a role above to view all currently assigned users in real time.</span>
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === 'security'
        ? (() => {
            const showUnsavedWarning = !message && isDirty && !isSaving;
            const statusTone = message ? messageTone : showUnsavedWarning ? 'warning' : '';

            return (
              <div className="settings-save-row">
                <span
                  className={`settings-save-status${statusTone ? ` ${statusTone}` : ''}`}
                  role={statusTone === 'error' ? 'alert' : 'status'}
                >
                  {showUnsavedWarning ? <AlertTriangle size={15} aria-hidden="true" /> : null}
                  {message || (showUnsavedWarning ? 'You have unsaved changes.' : '')}
                </span>
                <button
                  className="save-settings-button"
                  disabled={isSaving || !isDirty}
                  onClick={() => void saveSettings()}
                  type="button"
                >
                  {isSaving ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            );
          })()
        : null}

      {isVerifyRfidOpen ? (
        <div className="rfid-scan-backdrop" role="presentation">
          <section className="rfid-scan-modal" aria-labelledby="verify-rfid-title" role="dialog">
            <header>
              <div className="rfid-scan-brand">
                <span aria-hidden="true">ID</span>
                <div>
                  <strong>EINGRESS</strong>
                  <small>ATTENDANCE KIOSK</small>
                </div>
              </div>
              <button
                aria-label="Close RFID verification"
                onClick={closeVerifyRfidModal}
                type="button"
              >
                X
              </button>
            </header>

            {verifyRfidStep === 'saving' ? (
              <>
                <div className="rfid-scan-visual" aria-hidden="true">
                  <span className="rfid-id-card-symbol">
                    <i />
                    <span>
                      <b />
                      <b />
                      <b />
                    </span>
                  </span>
                </div>
                <h2 id="verify-rfid-title">Saving changes...</h2>
                <p>Please wait while we save your changes.</p>
              </>
            ) : verifyRfidStep === 'success' ? (
              <>
                <div className="rfid-scan-visual rfid-scan-visual-success" aria-hidden="true">
                  <Check size={64} strokeWidth={3} />
                </div>
                <h2 id="verify-rfid-title">Verification Successful</h2>
                <p>
                  Returning to home screen in {verifySuccessCountdown} second
                  {verifySuccessCountdown === 1 ? '' : 's'}...
                </p>
              </>
            ) : verifyRfidStep === 'error' ? (
              <>
                <div className="rfid-scan-visual rfid-scan-visual-error" aria-hidden="true">
                  <X size={64} strokeWidth={3} />
                </div>
                <h2 id="verify-rfid-title">Verification Failed</h2>
                <p>{verifyRfidError || 'Please try again.'}</p>
                <div className="rfid-scan-result-actions">
                  <button
                    className="rfid-scan-capture-button"
                    onClick={retryVerifyRfid}
                    type="button"
                  >
                    Scan Again
                  </button>
                  <button
                    className="rfid-scan-cancel-button"
                    onClick={closeVerifyRfidModal}
                    type="button"
                  >
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="rfid-scan-visual" aria-hidden="true">
                  <span className="rfid-id-card-symbol">
                    <i />
                    <span>
                      <b />
                      <b />
                      <b />
                    </span>
                  </span>
                </div>
                <h2 id="verify-rfid-title">Verify Your Identity</h2>
                <p>Tap your admin RFID card to confirm this change.</p>
                <label className="rfid-scan-input">
                  <span>RFID Number</span>
                  <input
                    autoFocus
                    inputMode="numeric"
                    onChange={(event) => setVerifyRfidInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void submitVerifiedChange();
                      }
                    }}
                    placeholder="Tap card or enter RFID"
                    value={verifyRfidInput}
                  />
                </label>
                <button
                  className="rfid-scan-capture-button"
                  onClick={() => void submitVerifiedChange()}
                  type="button"
                >
                  Confirm Changes
                </button>
              </>
            )}
            <div className="rfid-scan-dots" aria-hidden="true" />
          </section>
        </div>
      ) : null}

      {isChangeRfidOpen ? (
        <div className="rfid-scan-backdrop" role="presentation">
          <section className="rfid-scan-modal" aria-labelledby="change-rfid-title" role="dialog">
            <header>
              <div className="rfid-scan-brand">
                <span aria-hidden="true">ID</span>
                <div>
                  <strong>EINGRESS</strong>
                  <small>ATTENDANCE KIOSK</small>
                </div>
              </div>
              <button
                aria-label="Close RFID scanner"
                onClick={() => setIsChangeRfidOpen(false)}
                type="button"
              >
                X
              </button>
            </header>

            <div className="rfid-scan-visual" aria-hidden="true">
              <span className="rfid-id-card-symbol">
                <i />
                <span>
                  <b />
                  <b />
                  <b />
                </span>
              </span>
            </div>

            <h2 id="change-rfid-title">Place New ID</h2>
            <p>Your new ID is being registered... Please wait.</p>
            <label className="rfid-scan-input">
              <span>RFID Code</span>
              <input
                aria-describedby={changeRfidValidationError ? 'change-rfid-validation' : undefined}
                aria-invalid={Boolean(changeRfidValidationError)}
                autoFocus
                inputMode="numeric"
                onChange={(event) => {
                  setChangeRfidInput(event.target.value);
                  setChangeRfidError('');
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void submitRfidChange();
                  }
                }}
                placeholder="Tap card or enter RFID"
                value={changeRfidInput}
              />
            </label>
            {changeRfidValidationError ? (
              <p className="module-table-message error" id="change-rfid-validation" role="alert">
                {changeRfidValidationError}
              </p>
            ) : null}
            <button
              className="rfid-scan-capture-button"
              disabled={
                isChangingRfid || !changeRfidInput.trim() || Boolean(changeRfidValidationError)
              }
              onClick={() => void submitRfidChange()}
              type="button"
            >
              {isChangingRfid ? 'Saving...' : 'Use RFID'}
            </button>
            {changeRfidError ? (
              <p className="module-table-message error" role="alert">
                {changeRfidError}
              </p>
            ) : null}
            <div className="rfid-scan-dots" aria-hidden="true" />
          </section>
        </div>
      ) : null}

      {deleteTarget ? (
        <div className="delete-confirm-backdrop" onClick={closeDeleteModal} role="presentation">
          <section
            aria-describedby="delete-confirm-desc"
            aria-labelledby="delete-confirm-title"
            aria-modal="true"
            className="delete-confirm-dialog"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="delete-confirm-icon-wrap" aria-hidden="true">
              <AlertTriangle size={34} />
            </div>
            <h2 id="delete-confirm-title">
              Delete {deleteTarget.type === 'department' ? 'Department' : 'Role'}
            </h2>
            <p id="delete-confirm-desc" className="delete-confirm-warning">
              Are you sure you want to permanently delete <strong>"{deleteTarget.name}"</strong>?
            </p>
            <p className="delete-confirm-subtext">This action is permanent and cannot be undone.</p>
            {deleteTarget.userCount && deleteTarget.userCount > 0 ? (
              <p className="delete-confirm-user-notice">
                {deleteTarget.userCount} active user{deleteTarget.userCount === 1 ? '' : 's'}{' '}
                assigned to this {deleteTarget.type} will safely keep their historical records, but
                this {deleteTarget.type} will be permanently excluded from future assignments.
              </p>
            ) : null}
            {deleteModalError ? (
              <p className="module-table-message error delete-modal-error" role="alert">
                {deleteModalError}
              </p>
            ) : null}
            <div className="delete-confirm-actions">
              <button
                className="delete-confirm-cancel"
                disabled={isDeletingTarget}
                onClick={closeDeleteModal}
                type="button"
              >
                Cancel
              </button>
              <button
                className="delete-confirm-submit"
                disabled={isDeletingTarget}
                onClick={() => void confirmDeleteTarget()}
                type="button"
              >
                {isDeletingTarget ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}
