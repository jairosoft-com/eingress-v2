import {
  CalendarCheck,
  CalendarDays,
  MonitorSmartphone,
  ShieldCheck,
  ShieldAlert,
  Smartphone,
  TrendingDown,
  TrendingUp,
  UserCheck,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/useAuth';
import { API_BASE_URL, subscribeRealtimeMessages } from '../lib/api';
import { formatWorkedMinutes } from '../lib/attendanceFormat';
import {
  formatDate,
  formatTime,
  formatWeekdayShort,
  getLocalDateString,
} from '../lib/dateTimeFormat';
import { DateTimeSettings, useDateTimeSettings } from '../lib/systemSettingsStore';

type DashboardMetrics = {
  active_devices?: number;
  failed_attempts?: number;
  successful_attempts?: number;
  todays_attendance?: number;
  total_access?: number;
  total_users?: number;
  active_devices_yesterday?: number;
  failed_attempts_yesterday?: number;
  total_access_yesterday?: number;
  total_users_yesterday?: number;
};

type RecentActivityEvent = {
  area?: string | null;
  device?: string | null;
  device_name?: string | null;
  details?: string | null;
  employee_id?: string | null;
  employeeId?: string | null;
  event?: string;
  event_time?: string;
  id: number | string;
  result?: string;
  status?: string;
  time?: string;
  user?: string | null;
  user_name?: string | null;
};

type DashboardAttendanceRecord = {
  employee_id?: string | null;
  name?: string | null;
  department?: string | null;
  role?: string | null;
  attendance_date?: string | null;
  check_in_at?: string | null;
  check_out_at?: string | null;
  status?: string | null;
  location?: string | null;
  total_minutes?: number | null;
};

type DashboardAttendanceTrendPoint = {
  attendance_date?: string | null;
  check_ins?: number | null;
  check_outs?: number | null;
  total?: number | null;
};

type DashboardData = {
  metrics?: DashboardMetrics;
  recentEvents?: RecentActivityEvent[];
  attendanceRecords?: DashboardAttendanceRecord[];
  attendanceTrend?: DashboardAttendanceTrendPoint[];
};

async function fetchDashboardData(accessToken: string, date?: string, signal?: AbortSignal) {
  const url = date
    ? `${API_BASE_URL}/dashboard?date=${encodeURIComponent(date)}`
    : `${API_BASE_URL}/dashboard`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal,
  });
  const data = (await response.json().catch(() => null)) as DashboardData | null;

  return response.ok && data ? data : null;
}

function normalizeAccessEventKey(event: RecentActivityEvent, eventTimestamp: string) {
  if (typeof event.id === 'number') {
    return `access-${event.id}`;
  }

  if (typeof event.id === 'string' && event.id.trim()) {
    return event.id.trim();
  }

  return `${event.employeeId ?? event.employee_id ?? event.user ?? event.user_name ?? 'event'}-${eventTimestamp}`;
}

function toAccessEvent(event: RecentActivityEvent) {
  const status = event.status ?? event.result ?? 'Info';
  const eventTimestamp = event.time ?? event.event_time ?? new Date().toISOString();

  return {
    rowKey: normalizeAccessEventKey(event, eventTimestamp),
    user: event.user ?? event.user_name ?? 'Unknown',
    id: event.employeeId ?? event.employee_id ?? String(event.id ?? ''),
    event: event.event ?? (status === 'Granted' ? 'Access Granted' : 'Access Denied'),
    area: event.area ?? 'System',
    device: event.device ?? event.device_name ?? 'EIngress',
    details: event.details ?? null,
    sortTime: eventTimestamp,
    status:
      status === 'Granted' || status === 'Success'
        ? 'Success'
        : status === 'Denied' || status === 'Failed'
          ? 'Failed'
          : 'Info',
  };
}

function sortAccessEventsByTime(events: ReturnType<typeof toAccessEvent>[]) {
  const seenKeys = new Set<string>();
  const uniqueEvents = events.filter((event) => {
    if (seenKeys.has(event.rowKey)) {
      return false;
    }
    seenKeys.add(event.rowKey);
    return true;
  });

  return uniqueEvents.sort(
    (eventA, eventB) => new Date(eventB.sortTime).getTime() - new Date(eventA.sortTime).getTime(),
  );
}

function formatAttendanceTime(value: string | null | undefined, settings: DateTimeSettings) {
  if (!value) {
    return '';
  }

  return formatTime(value, settings);
}

function formatTrendLabel(value: string | null | undefined, settings: DateTimeSettings) {
  if (!value) {
    return '—';
  }

  return formatWeekdayShort(value, settings);
}

function getChangeBadge(
  today: number | null | undefined,
  yesterday: number | null | undefined,
): { delta?: string; trend?: 'up' | 'down' } {
  if (today == null || yesterday == null) {
    return {};
  }

  if (yesterday === 0) {
    return { delta: today === 0 ? '0%' : '—' };
  }

  const percentChange = Math.round(((today - yesterday) / yesterday) * 1000) / 10;

  if (percentChange === 0) {
    return { delta: '0%' };
  }

  return {
    delta: `${Math.abs(percentChange).toFixed(1)}%`,
    trend: percentChange > 0 ? 'up' : 'down',
  };
}

type EventTone = 'failed' | 'warning' | 'ok';

const RED_EVENTS = new Set(['user deleted', 'deleted user']);

const AMBER_EVENTS = new Set([
  'user disabled',
  'disabled user',
  'user deactivated',
  'deactivated user',
  'user auto-deactivated',
  'auto-deactivated user',
  'rfid access expired',
  'access expired',
]);

function getEventTone(event: ReturnType<typeof toAccessEvent>): EventTone {
  const name = event.event.trim().toLowerCase();

  if (RED_EVENTS.has(name)) return 'failed';
  if (AMBER_EVENTS.has(name)) return 'warning';
  if (event.status === 'Failed') return 'failed';

  return 'ok';
}

const initialAccessEvents: ReturnType<typeof toAccessEvent>[] = [];

export function DashboardPage() {
  const { session } = useAuth();
  const navigate = useNavigate();
  const dateTimeSettings = useDateTimeSettings();
  const todayString = getLocalDateString(new Date(), dateTimeSettings);
  const [customDate, setCustomDate] = useState<string | null>(null);
  const selectedDate = customDate ?? todayString;
  const dateInputRef = useRef<HTMLInputElement>(null);

  const [dashboardMetrics, setDashboardMetrics] = useState<DashboardMetrics | null>(null);
  const [accessEvents, setAccessEvents] = useState(initialAccessEvents);
  const [attendanceRecords, setAttendanceRecords] = useState<DashboardAttendanceRecord[]>([]);
  const [attendanceTrend, setAttendanceTrend] = useState<DashboardAttendanceTrendPoint[]>([]);

  const selectedDateRef = useRef(selectedDate);
  const todayStringRef = useRef(todayString);

  useEffect(() => {
    selectedDateRef.current = selectedDate;
  }, [selectedDate]);

  useEffect(() => {
    todayStringRef.current = todayString;
  }, [todayString]);

  useEffect(() => {
    if (!session?.accessToken) {
      return;
    }

    const controller = new AbortController();
    const requestDate = customDate ?? undefined;

    void fetchDashboardData(session.accessToken, requestDate, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted && data) {
          setDashboardMetrics(data.metrics ?? null);
          setAccessEvents(sortAccessEventsByTime((data.recentEvents ?? []).map(toAccessEvent)));
          setAttendanceRecords(data.attendanceRecords ?? []);
          setAttendanceTrend(data.attendanceTrend ?? []);
        }
      })
      .catch(() => {
        // Keep placeholders when the dashboard cannot be reached.
      });

    return () => controller.abort();
  }, [session?.accessToken, customDate, selectedDate]);

  useEffect(() => {
    if (!session?.accessToken) {
      return;
    }

    const accessToken = session.accessToken;
    let refreshController: AbortController | null = null;
    let latestRefreshId = 0;

    const refreshDashboard = (includeAttendance: boolean) => {
      const requestId = ++latestRefreshId;
      refreshController?.abort();
      const controller = new AbortController();
      refreshController = controller;
      const targetDate =
        selectedDateRef.current === todayStringRef.current ? undefined : selectedDateRef.current;

      void fetchDashboardData(accessToken, targetDate, controller.signal)
        .then((data) => {
          if (controller.signal.aborted || requestId !== latestRefreshId || !data) {
            return;
          }

          setDashboardMetrics(data.metrics ?? null);

          if (includeAttendance) {
            setAttendanceRecords(data.attendanceRecords ?? []);
            setAttendanceTrend(data.attendanceTrend ?? []);
            if (Array.isArray(data.recentEvents)) {
              const incomingEvents = data.recentEvents.map(toAccessEvent);
              setAccessEvents((currentEvents) =>
                sortAccessEventsByTime([...incomingEvents, ...currentEvents]).slice(0, 8),
              );
            }
          }
        })
        .catch(() => {
          // Keep the last known data if a realtime refresh is aborted or fails.
        });
    };

    const unsubscribe = subscribeRealtimeMessages(
      (message) => {
        if (message.type === 'dashboard:metrics-changed' && message.payload) {
          const metricsPayload = message.payload as DashboardMetrics;

          if (selectedDateRef.current === todayStringRef.current) {
            setDashboardMetrics((currentMetrics) => ({
              ...(currentMetrics ?? {}),
              active_devices: metricsPayload.active_devices ?? currentMetrics?.active_devices,
              failed_attempts: metricsPayload.failed_attempts ?? currentMetrics?.failed_attempts,
              successful_attempts:
                metricsPayload.successful_attempts ?? currentMetrics?.successful_attempts,
              todays_attendance:
                metricsPayload.todays_attendance ?? currentMetrics?.todays_attendance,
              total_access: metricsPayload.total_access ?? currentMetrics?.total_access,
              total_users: metricsPayload.total_users ?? currentMetrics?.total_users,
            }));
          }
        }

        if (message.type === 'attendance:changed') {
          refreshDashboard(true);
        }

        if (message.type === 'users:changed') {
          refreshDashboard(false);
        }

        const activityEvent = message.payload as RecentActivityEvent | undefined;

        if (message.type === 'activity:event' && activityEvent) {
          setAccessEvents((currentEvents) =>
            sortAccessEventsByTime([toAccessEvent(activityEvent), ...currentEvents]).slice(0, 8),
          );
        }
      },
      {
        onReconnect: () => refreshDashboard(true),
      },
    );

    return () => {
      refreshController?.abort();
      unsubscribe();
    };
  }, [session?.accessToken]);

  const isToday = selectedDate === todayString;
  const selectedDateLabel = formatDate(selectedDate, dateTimeSettings);
  const displayDateLabel = isToday ? `${selectedDateLabel} (Today)` : selectedDateLabel;

  const handleDateButtonClick = () => {
    if (dateInputRef.current) {
      if (typeof dateInputRef.current.showPicker === 'function') {
        try {
          dateInputRef.current.showPicker();
          return;
        } catch {
          // Fallback below
        }
      }
      dateInputRef.current.focus();
      dateInputRef.current.click();
    }
  };

  const metricValues: Record<string, number | null> = {
    'Active Devices': dashboardMetrics?.active_devices ?? null,
    'Successful Attempts': dashboardMetrics?.successful_attempts ?? null,
    'Failed Attempts': dashboardMetrics?.failed_attempts ?? null,
    "Today's Attendance": dashboardMetrics?.todays_attendance ?? null,
    'Total Access': dashboardMetrics?.total_access ?? null,
    'ACTIVE USERS': dashboardMetrics?.total_users ?? null,
  };
  const yesterdayValues: Record<string, number | undefined> = {
    'Active Devices': dashboardMetrics?.active_devices_yesterday,
    'Failed Attempts': dashboardMetrics?.failed_attempts_yesterday,
    'Total Access': dashboardMetrics?.total_access_yesterday,
    'ACTIVE USERS': dashboardMetrics?.total_users_yesterday,
  };

  const metricDefinitions = [
    {
      label: 'ACTIVE USERS',
      value: '1,248',
      Icon: UserCheck,
      tone: 'green',
    },
    {
      label: "Today's Attendance",
      value: '—',
      description: isToday ? 'Unique users scanned today' : 'Unique users scanned',
      Icon: CalendarCheck,
      tone: 'blue',
    },
    {
      label: 'Total Access',
      value: '1,102',
      Icon: MonitorSmartphone,
      tone: 'purple',
    },
    {
      label: 'Successful Attempts',
      value: '0',
      description: isToday ? 'Granted scans today' : 'Granted scans',
      Icon: ShieldCheck,
      tone: 'green',
    },
    {
      label: 'Failed Attempts',
      value: '23',
      Icon: ShieldAlert,
      tone: 'amber',
    },
    {
      label: 'Active Devices',
      value: '12',
      Icon: Smartphone,
      tone: 'blue',
    },
  ];

  const metrics = metricDefinitions.map((metric) => {
    const liveValue = metricValues[metric.label];

    return {
      ...metric,
      ...getChangeBadge(liveValue, yesterdayValues[metric.label]),
      value: liveValue === null ? '-' : liveValue.toLocaleString(),
    };
  });
  const trendValues = attendanceTrend.map((point) =>
    Math.max(Number(point.total ?? 0), Number(point.check_ins ?? 0), Number(point.check_outs ?? 0)),
  );
  const maxTrendValue = trendValues.length > 0 ? Math.max(...trendValues, 1) : 1;
  const trendBars = attendanceTrend.map((point) => {
    const total = Number(point.total ?? 0);
    const barHeight = Math.max(16, Math.round((total / maxTrendValue) * 130));

    return {
      label: formatTrendLabel(point.attendance_date, dateTimeSettings),
      value: total,
      barHeight,
    };
  });
  const firstName = session?.adminName?.trim().split(/\s+/)[0] || 'Admin';

  return (
    <section className="dashboard-page" aria-labelledby="dashboard-title">
      <header className="dashboard-header">
        <div>
          <h1 id="dashboard-title">Admin Dashboard</h1>
          <p>
            Welcome back, {firstName}! Here's what's happening with your system{' '}
            {isToday ? 'today' : `on ${selectedDateLabel}`}.
          </p>
        </div>

        <div className="date-picker-control">
          <button
            className="date-button"
            type="button"
            onClick={handleDateButtonClick}
            title="Select date"
            aria-label="Select date"
          >
            <CalendarDays size={20} />
            <span>{displayDateLabel}</span>
          </button>
          <input
            ref={dateInputRef}
            type="date"
            max={todayString}
            aria-label="Select date"
            className="dashboard-date-input"
            value={selectedDate}
            onChange={(event) => {
              const val = event.target.value;
              if (val && val <= todayString) {
                setCustomDate(val === todayString ? null : val);
              }
            }}
          />
          {!isToday && (
            <button
              type="button"
              className="today-reset-button"
              onClick={() => setCustomDate(null)}
              title="Reset to today"
              aria-label="Reset date to today"
            >
              Today
            </button>
          )}
        </div>
      </header>

      <div className="stats-grid">
        {metrics.map(({ Icon, delta, description, label, tone, trend, value }) => {
          const TrendIcon = trend === 'up' ? TrendingUp : TrendingDown;

          return (
            <article className="stat-card" key={label}>
              <span className={`stat-icon ${tone}`}>
                <Icon size={30} />
              </span>
              <div>
                <span>{label}</span>
                <strong>{value}</strong>
                <small>{description ?? 'vs yesterday'}</small>
              </div>
              {delta ? (
                <span className={trend ? `stat-delta ${trend}` : 'stat-delta'}>
                  {trend ? <TrendIcon size={16} /> : null}
                  {delta}
                </span>
              ) : null}
            </article>
          );
        })}
      </div>

      <div className="dashboard-grid">
        <section className="panel trend-panel" aria-labelledby="attendance-trend-title">
          <div className="panel-heading">
            <h2 id="attendance-trend-title">
              Attendance Trend <span>(Last 7 Days)</span>
            </h2>
            <button className="ghost-select" type="button">
              Last 7 Days
            </button>
          </div>

          <div className="bar-chart" aria-label="Attendance trend bar chart">
            {trendBars.length > 0 ? (
              trendBars.map((bar) => (
                <div className="bar-item" key={bar.label}>
                  <strong>{bar.value}</strong>
                  <span style={{ height: `${bar.barHeight}px` }} />
                  <small>{bar.label}</small>
                </div>
              ))
            ) : (
              <div className="bar-empty-state">No attendance trend data available yet.</div>
            )}
          </div>
        </section>

        <section className="panel events-panel" aria-labelledby="recent-events-title">
          <div className="panel-heading">
            <h2 id="recent-events-title">Recent Access Events</h2>
            <button className="text-button" type="button" onClick={() => navigate('/access-logs')}>
              View all
            </button>
          </div>

          <div className="events-table">
            <table>
              <thead>
                <tr>
                  <th>User</th>
                  <th>Event</th>
                  <th>Device</th>
                  <th>Time</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {accessEvents.map((event) => (
                  <tr key={event.rowKey}>
                    <td>
                      <span className="user-cell">
                        <span className="mini-avatar">{event.user.charAt(0)}</span>
                        <span>
                          <strong>{event.user}</strong>
                          <small>{event.id}</small>
                        </span>
                      </span>
                    </td>
                    <td>
                      <strong className={`event-${getEventTone(event)}`}>{event.event}</strong>
                      <small>{event.area}</small>
                    </td>
                    <td>{event.device}</td>
                    <td>{formatTime(event.sortTime, dateTimeSettings)}</td>
                    <td>
                      <span
                        className={`status${event.status === 'Failed' ? ' failed' : event.status === 'Info' ? ' info' : ''}`}
                        title={
                          event.status === 'Info'
                            ? [
                                `Event: ${event.event}`,
                                `User: ${event.user}${event.id ? ` (${event.id})` : ''}`,
                                `Module: ${event.area}`,
                                event.details ? `Details: ${event.details}` : null,
                              ]
                                .filter(Boolean)
                                .join('\n')
                            : undefined
                        }
                        aria-label={
                          event.status === 'Info'
                            ? `Info. Event: ${event.event}. User: ${event.user}. Module: ${event.area}.${event.details ? ` Details: ${event.details}` : ''}`
                            : event.status
                        }
                        tabIndex={event.status === 'Info' ? 0 : undefined}
                      >
                        {event.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section
        className="panel attendance-table-panel"
        aria-labelledby="dashboard-attendance-title"
      >
        <div className="panel-heading">
          <h2 id="dashboard-attendance-title">
            {isToday ? "Today's Attendance" : `Attendance (${selectedDateLabel})`}
          </h2>
          <button className="text-button" type="button" onClick={() => navigate('/attendance')}>
            View all
          </button>
        </div>

        <div className="attendance-table-wrapper">
          <table className="attendance-table">
            <thead>
              <tr>
                <th>Employee ID</th>
                <th>Name</th>
                <th>Department</th>
                <th>Time In</th>
                <th>Time Out</th>
                <th>Status</th>
                <th>Total Hours</th>
                <th>Location</th>
              </tr>
            </thead>
            <tbody>
              {attendanceRecords.length > 0 ? (
                attendanceRecords.map((record, index) => (
                  <tr
                    key={
                      record.employee_id
                        ? `${record.attendance_date ?? 'today'}-${record.employee_id}`
                        : `record-${index}`
                    }
                  >
                    <td>{record.employee_id ?? '—'}</td>
                    <td>{record.name ?? 'Unknown user'}</td>
                    <td>{record.department ?? '—'}</td>
                    <td>{formatAttendanceTime(record.check_in_at, dateTimeSettings) || '—'}</td>
                    <td>{formatAttendanceTime(record.check_out_at, dateTimeSettings) || '—'}</td>
                    <td>
                      <span
                        className={`attendance-status ${(record.status ?? 'present').toLowerCase().replace(/\s+/g, '-')}`}
                      >
                        {record.status ?? 'Present'}
                      </span>
                    </td>
                    <td>{formatWorkedMinutes(record.total_minutes)}</td>
                    <td>{record.location ?? 'Office'}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={8} className="empty-state-row">
                    {isToday
                      ? 'No attendance records are available for today yet.'
                      : `No attendance records are available for ${selectedDateLabel}.`}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  );
}
