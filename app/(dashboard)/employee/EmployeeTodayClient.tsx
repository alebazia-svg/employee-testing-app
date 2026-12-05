'use client';
import { externalCashSinceCount, handoverCashBoundary } from '@/lib/handover-external-cash';
import { CashChecklistSheet, CashChecklistAmount } from '@/components/CashChecklistSheet';
import { CashOperationStatusRow } from '@/components/CashOperationStatusRow';
import { EmployeeFinishDayCard } from '@/components/workday/EmployeeFinishDayCard';
import { RetailCashHandoverCard } from '@/components/RetailCashHandoverCard';
import { usesRetailCashHandover } from '@/lib/workday';
import {employeeObservedFetch} from '@/lib/employee-observed-fetch';
import { workflowEvent } from '@/lib/employee-workflow-client';
import { useEmployeeScreenLayer } from '@/components/EmployeeScreenObservation';
import { transferEmployeeCash, saveEmployeeCashIntent, prepareEmployeeCashPhoto, CashTransferError } from '@/lib/employee-cash-transfer';
import { CASH_PHOTO_ACCEPT } from '@/lib/cash-photo-validation';
import { readEmployeeCashReceipt, watchEmployeeCashPersistence } from '@/lib/employee-cash-receipt';
import { cashDuplicateResult } from '@/lib/cash-operation-duplicate';
import { ATTENDANCE_END_MINUTES, needsWorkdayEndReminder } from '@/lib/workday-end-policy';

import { kkmCloseConfirmation } from '@/lib/kkm-close-confirmation';
import { HandoverAuditShown } from '@/components/HandoverAuditShown';
import { useEmployeeActivityVisit, sendEmployeeActivity } from '@/components/EmployeeActivityTracker';
import { beginEmployeeOperation, useEmployeePeriodView } from '@/components/EmployeeOperationAudit';
import { useEmployeePreview, EmployeePreviewNotice } from '@/components/EmployeePreviewProvider';
import { closeReasonRequiresComment } from '@/lib/workday-close-request';
import { employeeExpenseHint, type EmployeeExpenseSnapshot } from '@/lib/employee-expense-policy';
import { EmployeeAttentionPanel } from '@/components/workday/EmployeeAttentionPanel';
import { completedWithoutEncashment } from '@/lib/workday-close-view';

import { useProcurementMobileNavigation } from '@/components/ProcurementMobileNavigation';
import { EmployeeNavigation } from '@/components/EmployeeNavigation';
import { EmployeeRetailPromoProvider } from '@/components/EmployeeRetailPromoProvider';
import { initialEmployeeSection } from '@/lib/employee-navigation';
import { PersonalPayrollClient } from './payroll/PersonalPayrollClient';
import './payroll/payroll.css';
import jsQR from 'jsqr';
import { WorkdayQrPhotoScanner, type WorkdayQrPhotoHandle } from './WorkdayQrPhotoScanner';
import { usesWorkdayQrPhotoFallback } from '@/lib/workday-qr-mode';
import { cashRecountInputError } from '@/lib/cash-recount-input';
import { checklistScrollTarget } from '@/lib/checklist-viewport';
import { parseWorkdayQrDepartment } from '@/lib/workday-qr';
import {
  PremiumCameraIcon,
  PremiumCheckCircleIcon,
  PremiumClockIcon,
  PremiumClipboardCheckIcon,
  PremiumDangerTriangleIcon,
} from '@/components/PwaPreviewIcons';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  BadgePercent,
  Banknote,
  BriefcaseBusiness,
  CalendarDays,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  LogOut,
  MoreHorizontal,
  CreditCard,
  HandCoins,
  Pencil,
  ReceiptText,
  RefreshCw,
  QrCode,
  ScanQrCode,
  TriangleAlert,
  Users,
  Vault,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmployeeCloseBlockedSheet, type EmployeeBlockingItem } from '@/components/EmployeeCloseBlockedSheet';
import { startVisibleSync } from '@/lib/visible-sync';
import { useEmployeeAppUpdate } from '@/lib/use-employee-app-update';
import { createIdempotencyKey } from '@/lib/idempotency-key';
import { workdayIssueView } from '@/lib/workday-control-issue-view';
import { terminalFiscalEmployeeReviewSummary } from '@/lib/terminal-fiscal-employee-review-view';
import { buildDateRange, formatDateLabel, formatTime, getMoscowMinutes, getShiftOptionsForDepartment, shiftOptions, supportedShiftCodesByDepartment, usesWorkdayShiftControl } from '@/lib/workday';
import { cn } from '@/lib/utils';
import { buildShiftHandoverSteps } from '@/lib/shift-control-policy';
import { canEditDianaPastSchedule } from '@/lib/diana-october-schedule';
import { actualColleagueWorkday, colleaguePresence } from '@/lib/workday-presence';
import { expectedColleagueShiftCode, hasColleagueShiftConflict } from '@/lib/workday-colleague-shift';
import { formatDurationWithSeconds } from '@/lib/workday-duration';
import { scheduleCoverage, schedulePersonLabel, schedulePersonName, scheduleWorkingCountAfterChange, type ScheduleCoverage } from '@/lib/work-schedule-coverage';
import { buildSchedulePlanChanges, toggleSchedulePlanDate, bulkScheduleCounts, type BulkScheduleStatus } from '@/lib/work-schedule-bulk';
import { scheduleNearReminder } from '@/lib/schedule-near-reminder';
import {
  cashOutboxFormData,
  cashOutboxResponseAcknowledges,
  cashMetadataAcknowledges,
  type EmployeeCashOutboxItem,
} from '@/lib/employee-cash-outbox';
import {
  listRetainedEmployeeCashOutboxItems as listEmployeeCashOutboxItems,
  removeRetainedEmployeeCashOutboxItem as removeEmployeeCashOutboxItem,
  retainEmployeeCashOutboxItem as saveEmployeeCashOutboxItem,
  isEmployeeCashPhotoVolatile,
  hasVolatileEmployeeCashPhoto,
  stopReviewedCashPhotoRetry,
  prepareEmployeeCashStorage,
} from '@/lib/employee-cash-photo-retention';
import { EmployeePortalHeader, employeeHeaderDateLabel } from './EmployeePortalHeader';
import { EmployeeActionReminder, usePublishWorkdayReminder } from '@/components/workday/EmployeeActionReminder';
import { StaleWorkdayCloseSheet } from './StaleWorkdayCloseSheet';
import { EmployeeWeekScheduleSheet } from '@/components/workday/EmployeeWeekScheduleSheet';
import { pushAskAllowed, weekSheetAutoAllowed, weekSheetChanges, weekSheetDays, weekSheetLastWeek, weekSheetRequests, weekSheetThroughLabel, type WeekSheetStatus } from '@/lib/schedule-week-sheet';
import { EmployeeAppSetupProposal, useAppSetupProposal } from '@/components/workday/EmployeeAppSetupProposal';
import { earlyFinishReasons, lateArrivalReasons, lateArrivalThresholdMinutes, type WorkdayDeviationKind } from '@/lib/workday-deviation';

const lateArrivalChoiceLabels: Record<keyof typeof lateArrivalReasons, string> = {
  forgot_mark: 'Забыл отметить',
  personal: 'Личная причина',
  connection: 'Нет интернета',
  portal: 'Сбой портала',
  other: 'Другое',
};

function BottomSheetDragHandle({ onDismiss, disabled = false }: { onDismiss: () => void; disabled?: boolean }) {
  const startYRef = useRef<number | null>(null);
  const startTimeRef = useRef(0);
  const offsetRef = useRef(0);
  const sheetRef = useRef<HTMLElement | null>(null);
  const dismissTimerRef = useRef<number | null>(null);

  const resetSheet = useCallback(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    sheet.style.transition = 'transform 180ms ease-out';
    sheet.style.transform = 'translateY(0)';
    sheet.style.willChange = '';
  }, []);

  const finishDrag = useCallback(() => {
    if (startYRef.current === null) return;
    const elapsed = Math.max(1, performance.now() - startTimeRef.current);
    const shouldDismiss = offsetRef.current >= 72 || (offsetRef.current >= 24 && offsetRef.current / elapsed >= 0.55);
    startYRef.current = null;

    if (!shouldDismiss || disabled) {
      resetSheet();
      return;
    }

    const sheet = sheetRef.current;
    if (sheet) {
      sheet.style.transition = 'transform 180ms ease-in';
      sheet.style.transform = 'translateY(110%)';
    }
    dismissTimerRef.current = window.setTimeout(() => {
      resetSheet();
      onDismiss();
    }, 180);
  }, [disabled, onDismiss, resetSheet]);

  useEffect(() => () => {
    if (dismissTimerRef.current !== null) window.clearTimeout(dismissTimerRef.current);
  }, []);

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (disabled) return;
    const sheet = event.currentTarget.closest<HTMLElement>('.employee-material-sheet');
    if (!sheet) return;
    sheetRef.current = sheet;
    startYRef.current = event.clientY;
    startTimeRef.current = performance.now();
    offsetRef.current = 0;
    sheet.style.transition = 'none';
    sheet.style.willChange = 'transform';
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (startYRef.current === null || disabled) return;
    const offset = Math.max(0, event.clientY - startYRef.current);
    offsetRef.current = offset;
    if (sheetRef.current) sheetRef.current.style.transform = `translateY(${offset}px)`;
  }

  return (
    <><EmployeePreviewNotice /><div
      className={cn('-mx-2 -mt-3 mb-1 flex h-8 touch-none items-center justify-center', disabled ? 'cursor-default' : 'cursor-grab active:cursor-grabbing')}
      aria-hidden='true'
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={() => { startYRef.current = null; resetSheet(); }}
    >
      <span className='h-1.5 w-12 rounded-full bg-slate-300' />
    </div></>
  );
}

function uploadFormData<T>(
  url: string,
  method: 'POST' | 'PATCH',
  formData: FormData,
  fallbackError: string,
  onProgress?: (progress: number) => void,
  onUploaded?: () => void,
) {
  return new Promise<T>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(method, url);
    request.timeout = 120_000;
    onProgress?.(0);
    request.upload.onprogress = (event) => {
      if (!event.lengthComputable || event.total <= 0) return;
      onProgress?.(Math.min(99, Math.round((event.loaded / event.total) * 100)));
    };
    request.upload.onload = () => onUploaded?.();
    request.onload = () => {
      onProgress?.(100);
      let result: unknown = null;
      try {
        result = request.responseText ? JSON.parse(request.responseText) : null;
      } catch {
        reject(new Error(fallbackError));
        return;
      }
      if (request.status >= 200 && request.status < 300) {
        resolve(result as T);
        return;
      }
      const error = isRecord(result) && typeof result.error === 'string' ? result.error : fallbackError;
      reject(new EmployeeApiError(error, isRecord(result) && typeof result.code === 'string' ? result.code : '', result));
    };
    request.onerror = () => reject(new EmployeeNetworkError('Связь прервалась при сохранении.'));
    request.ontimeout = () => reject(new EmployeeNetworkError('Сохранение занимает слишком долго.'));
    request.send(formData);
  });
}

async function submitFormData<T>(
  url: string,
  method: 'POST' | 'PATCH',
  formData: FormData,
  fallbackError: string,
  onProgress?: (progress: number) => void,
) {
  const containsPhoto = Array.from(formData.values()).some((value) => value instanceof File && value.size > 0);
  if (containsPhoto) return uploadFormData<T>(url, method, formData, fallbackError, onProgress);

  let response: Response;
  try {
    response = await fetch(url, { method, body: formData });
  } catch {
    throw new EmployeeNetworkError('Нет связи с порталом. Попробуйте ещё раз, когда связь восстановится.');
  }
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = isRecord(result) && typeof result.error === 'string' ? result.error : fallbackError;
    throw new EmployeeApiError(error, isRecord(result) && typeof result.code === 'string' ? result.code : '', result);
  }
  return result as T;
}

function photoSavingLabel(progress: number | null) {
  if (progress === null || progress <= 0) return 'Подготавливаем фото...';
  if (progress >= 100) return 'Сохраняем результат...';
  return `Отправляем фото · ${progress}%`;
}

class EmployeeApiError extends Error {
  constructor(message: string, readonly code: string, readonly payload: unknown) {
    super(message);
  }
}

class EmployeeNetworkError extends Error {}

type UserSummary = {
  workdayControlMode?: string;
  qrScanMode?: string;
  id: number;
  name: string;
  department: string;
  portalArea?: string;
};

type ScheduleEntry = {
  id: number;
  userId: number;
  date: string;
  department: string;
  status: string;
  user?: UserSummary;
};

type EmployeeVacation = {
  id: string;
  userId: number;
  department: string;
  dateFrom: string;
  dateTo: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  user?: UserSummary;
};

type PendingScheduleChange = {
  date: string;
  status: 'working' | 'off';
  coverage: ScheduleCoverage;
  copy: { title: string; body: string; action: string };
};

type WorkDayEntry = {
  id: number;
  userId: number;
  date: string;
  department: string;
  shiftCode: string;
  shiftLabel: string;
  shiftStartMinutes?: number | null;
  shiftEndMinutes?: number | null;
  startedAt: string | Date;
  endedAt: string | Date | null;
  lateMinutes: number;
  comment: string;
  status: string;
  createdAt?: string | Date;
  deviations?: WorkdayDeviation[];
};

type WorkdayDeviation = {
  id: string;
  workDayEntryId: number;
  kind: string;
  reasonCode: string;
  comment: string;
  lateMinutesSnapshot: number | null;
  requestedEndMinutes: number | null;
  reportedAt: string;
};

type DepartmentWorkdayPresence = Pick<WorkDayEntry, 'userId' | 'date' | 'status' | 'shiftCode' | 'startedAt' | 'endedAt'>;

type ShiftControlTask = {
  id: number;
  runId: number;
  title: string;
  category: string;
  sortOrder: number;
  required: boolean;
  plannedTimeMinutes: number | null;
  status: string;
  completedAt: string | Date | null;
  numericValue: number | null;
  integerValue: number | null;
  booleanValue: boolean | null;
  textValue: string | null;
  handoverData?: unknown;
  comment: string;
};

type ShiftControlRun = {
  id: number;
  workDayEntryId: number;
  userId: number;
  department: string;
  date: string;
  status: string;
  startedAt: string | Date;
  completedAt?: string | Date | null;
};

type ShiftControlState = {
  run: ShiftControlRun | null;
  tasks: ShiftControlTask[];
};

type CashOperation = {
  separate?: boolean;
  oneCPostedAt?: string | null;
  id: number;
  userId: number;
  workDayEntryId: number;
  date: string;
  direction: 'phone_reserve' | 'deposit_safe';
  amount: number;
  photoPath: string;
  photoExpectedSha256?: string | null;
  photoReceivedAt?: string | Date | null;
  updatedAt?: string | Date;
  comment: string;
  status: string;
  createdAt: string | Date;
};

function mergeCashOperation(current: CashOperation[], incoming: CashOperation) {
  const existing = current.find(row => row.id === incoming.id);
  if (existing?.updatedAt && incoming.updatedAt && new Date(existing.updatedAt).getTime() > new Date(incoming.updatedAt).getTime()) return current;
  return [incoming, ...current.filter(row => row.id !== incoming.id)];
}

type RequiredWorkdayIssue = {
  id: number;
  ruleKey: string;
  severity: string;
  title: string;
  detail: string;
  sourceData: unknown;
  originDate: string;
  detectedAt: string;
  lastDetectedAt: string;
};

type OpenPaymentCheck = {
  id: string;
  bankOperationAt: string;
  amountKopecks: number;
  detectedAt: string;
};

type WorkdayCloseException = {
  id: string;
  status: string;
  reasonCode: string;
  comment: string;
  issueIds: unknown;
  decisionComment: string;
  requestedAt: string;
  decidedAt: string | null;
  consumedAt: string | null;
};

type Props = {
  cashMetadataFirstEnabled?: boolean;
  payrollEnabled?: boolean;
  payrollPaidHistory?: boolean;
  retailPromoParticipant?: boolean;
  user: UserSummary;
  today: string;
  initialScheduleMonth?: string;
  ownSchedule: ScheduleEntry[];
  departmentSchedule: ScheduleEntry[];
  departmentUsers: UserSummary[];
  departmentWorkdays: DepartmentWorkdayPresence[];
  departmentVacations?: EmployeeVacation[];
  todayWorkDay: WorkDayEntry | null;
  unfinishedWorkDay: WorkDayEntry | null;
  shiftControl: ShiftControlState;
  cashOperations: CashOperation[];
  requiredIssues: RequiredWorkdayIssue[];
  paymentChecks: OpenPaymentCheck[];
  closeExceptionRequest: WorkdayCloseException | null;
  cashEncashmentExceptionRequest: WorkdayCloseException | null;
  shiftCorrection?: ShiftCorrectionState;
  ownVacations?: EmployeeVacation[];
};

type ShiftCorrectionState = {
  canCorrect: boolean;
  allowedShiftCodes: string[];
  hint: string;
};

type EmployeeWorkdaySnapshot = {
  workDay: WorkDayEntry | null;
  unfinishedWorkDay: WorkDayEntry | null;
  departmentWorkdays: DepartmentWorkdayPresence[];
  departmentVacations: EmployeeVacation[];
  shiftControl: ShiftControlState;
  cashOperations: CashOperation[];
  requiredIssues: RequiredWorkdayIssue[];
  paymentChecks: OpenPaymentCheck[];
  closeExceptionRequest: WorkdayCloseException | null;
  cashEncashmentExceptionRequest: WorkdayCloseException | null;
  shiftCorrection: ShiftCorrectionState;
};

type Tab = 'day' | 'schedule' | 'payroll' | 'attention';
type ScheduleMode = 'list' | 'month';
type QrScannerState = 'idle' | 'starting' | 'scanning' | 'found' | 'error';
type ShiftTaskDraft = {
  numericValue: string;
  integerValue: string;
  booleanValue: boolean;
  comment: string;
  terminalReceiptsPhoto: File | null;
};
type HandoverPhotoKey =
  | 'personalStatementPhoto'
  | 'terminalReceiptsPhoto'
  | 'tbankReceiptsPhoto'
  | 'tbankTerminalReportPhoto'
  | 'zReportPhoto'
  | 'encashmentDocumentPhoto';
type HandoverSavedPhoto = {
  storagePath?: string;
  originalName?: string;
};
type HandoverPhotoValue = File | HandoverSavedPhoto | null;
type HandoverDraft = {
  personalStatementPhoto: HandoverPhotoValue;
  terminalReceiptsPhoto: HandoverPhotoValue;
  personalCashBalance: string;
  reserveCashBalance: string;
  discrepancyType: '' | 'none' | 'surplus' | 'shortage';
  discrepancyAmount: string;
  cashCommentRequired: boolean;
  terminalHadOperations: '' | 'yes' | 'no';
  terminalReconciliation: '' | 'matched' | 'discrepancy';
  terminalComment: string;
  hasTbankCredit: '' | 'yes' | 'no';
  tbankReceiptsPhoto: HandoverPhotoValue;
  tbankTerminalReportPhoto: HandoverPhotoValue;
  tbankTerminalTotal: string;
  zReportPhoto: HandoverPhotoValue;
  encashmentAmount: string;
  encashmentDirection: '' | 'phone_reserve' | 'deposit_safe';
  encashmentDocumentPhoto: HandoverPhotoValue;
  comment: string;
};
type CashOperationDraft = {
  baselineId?: number | null;
  direction: CashOperation['direction'] | null;
  amount: string;
  comment: string;
  idempotencyKey: string;
};

const EMPTY_CASH_FORM_IDLE_MS = 2 * 60_000;
const CASH_FORM_BACKGROUND_RESET_MS = 5 * 60_000;
const OTHER_TASKS_IDLE_MS = 45_000;

const workdaySyncIntervalMs = 60_000;
const scheduleSyncIntervalMs = 30_000;
const workdaySyncTimeoutMs = 15_000;

function cameraErrorMessage(error: unknown) {
  if (!(error instanceof DOMException)) return 'Не удалось открыть камеру. Попробуйте ещё раз.';
  if (error.name === 'NotAllowedError' || error.name === 'SecurityError') return 'Доступ к камере запрещён. Разрешите камеру для портала и попробуйте снова.';
  if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') return 'Камера не найдена на этом устройстве.';
  if (error.name === 'NotReadableError' || error.name === 'TrackStartError') return 'Камера занята другим приложением или временно недоступна.';
  if (error.name === 'OverconstrainedError') return 'Не удалось выбрать заднюю камеру. Попробуйте ещё раз.';
  if (error.name === 'AbortError') return 'Запуск камеры был прерван. Попробуйте ещё раз.';
  return `Камера недоступна: ${error.name}`;
}

function WorkdayQrScanner({
  userDepartment,
  onPreviewNext,
  onCancel,
  onAccepted,
}: {
  userDepartment: string;
  onPreviewNext?: () => void;
  onCancel: () => void;
  onAccepted: (result: { department: string; qrPayload: string }) => void;
}) {
  const inspection = useEmployeePreview();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameRef = useRef<number | null>(null);
  const [state, setState] = useState<QrScannerState>('idle');
  const [error, setError] = useState('');

  useEmployeeScreenLayer({dialog:'form',form:'qr'},60);
  useEffect(()=>{if(!inspection&&state==='error')workflowEvent('qr','error_shown');},[state,error,Boolean(inspection)]);
  function stopCamera() {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  function scanFrame() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < HTMLMediaElement.HAVE_ENOUGH_DATA) {
      frameRef.current = window.requestAnimationFrame(scanFrame);
      return;
    }

    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) {
      frameRef.current = window.requestAnimationFrame(scanFrame);
      return;
    }

    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      setError('Не удалось подготовить изображение с камеры.');
      setState('error');
      stopCamera();
      return;
    }

    context.drawImage(video, 0, 0, width, height);
    const imageData = context.getImageData(0, 0, width, height);
    const code = jsQR(imageData.data, width, height, { inversionAttempts: 'attemptBoth' });

    if (code?.data) {
      const department = parseWorkdayQrDepartment(code.data);
      if (!department) {
        setError('Это не QR-код начала рабочего дня. Отсканируйте QR-код отдела в магазине.');
        setState('error');
        stopCamera();
        return;
      }
      if (department !== userDepartment) {
        setError(`Этот QR-код для отдела «${departmentLabel(department)}». Отсканируйте QR своего отдела.`);
        setState('error');
        stopCamera();
        return;
      }
      workflowEvent('qr','response_received');
      setState('found');
      stopCamera();
      onAccepted({ department, qrPayload: code.data });
      return;
    }

    frameRef.current = window.requestAnimationFrame(scanFrame);
  }

  async function startCamera() {
    if (inspection) return;
    setError('');
    setState('starting');
    stopCamera();
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('getUserMedia is not available', 'NotSupportedError');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      if (!videoRef.current) return;
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      setState('scanning');
      frameRef.current = window.requestAnimationFrame(scanFrame);
    } catch (reason) {
      stopCamera();
      setError(cameraErrorMessage(reason));
      setState('error');
    }
  }

  useEffect(() => {
    startCamera();
    return () => stopCamera();
  }, []);

  return (
    <div className='employee-material-scanner fixed inset-0 z-50 bg-slate-950 text-white'>
      <div className='mx-auto flex min-h-screen w-full max-w-md flex-col px-5 py-5'>
        <div className='mb-4 flex items-center justify-between gap-3'>
          <div>
            <p className='text-xs font-black uppercase tracking-[0.22em] text-[#efbd37]'>Начало дня</p>
            <h2 className='mt-1 text-2xl font-black leading-tight'>Отсканируйте QR отдела</h2>
          </div>
          <button type='button' onClick={()=>{if(!inspection)workflowEvent('qr','closed');onCancel();}} className='flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white' aria-label='Закрыть сканер'>
            <X className='h-6 w-6' />
          </button>
        </div>

        {inspection && <div className='mb-3 rounded-xl bg-white/10 p-3 text-sm'><p>Проверка интерфейса · камера и начало смены отключены</p><button type='button' onClick={onPreviewNext} className='mt-2 min-h-11 underline'>Посмотреть выбор смены</button></div>}
        <div className='employee-material-camera relative flex-1 overflow-hidden rounded-3xl bg-black shadow-2xl shadow-black/40'>
          {!inspection && <video ref={videoRef} className='h-full w-full object-cover' muted playsInline autoPlay />}
          <canvas ref={canvasRef} className='hidden' />
          <div className='pointer-events-none absolute inset-0 flex items-center justify-center'>
            <div className='employee-material-scan-frame h-56 w-56 rounded-3xl border-4 border-[#efbd37] shadow-[0_0_0_999px_rgba(2,6,23,0.42)]' />
          </div>
          <div className='pwa-scan-instruction absolute inset-x-4 top-4 rounded-2xl bg-slate-950/70 px-4 py-3 text-center backdrop-blur'>
            <p className='text-sm font-extrabold'>Наведите камеру на QR-код на рабочем месте</p>
          </div>
          {state === 'starting' && (
            <div className='pwa-scan-loading absolute inset-x-4 bottom-4 rounded-2xl bg-slate-950/80 px-4 py-3 text-center text-sm font-extrabold backdrop-blur'>
              <RefreshCw className='mx-auto mb-2 h-5 w-5 animate-spin text-[#efbd37]' />
              Открываю камеру
            </div>
          )}
          {state === 'found' && (
            <div className='pwa-scan-success absolute inset-4 flex items-center justify-center rounded-3xl bg-green-500/90 text-center backdrop-blur'>
              <div>
                <PremiumCheckCircleIcon color='#ffffff' secondaryColor='#b7e9ac' secondaryOpacity={0.72} className='mx-auto h-14 w-14' />
                <p className='mt-3 text-2xl font-black'>QR принят</p>
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className='employee-material-scanner-warning mt-4 rounded-2xl border border-amber-300/40 bg-amber-300/10 px-4 py-3 text-sm font-bold text-amber-50'>
            {error}
            <button type='button' onClick={startCamera} className='mt-3 flex min-h-11 w-full items-center justify-center rounded-xl bg-[#efbd37] px-3 font-black text-[#17202a]'>
              Попробовать ещё раз
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function scheduleTone(status: string | null | undefined) {
  if (status === 'working') return 'employee-material-status employee-material-status-green';
  if (status === 'off') return 'employee-material-status employee-material-status-slate';
  return 'employee-material-status employee-material-status-unselected';
}

function scheduleLabel(status: string | null | undefined) {
  if (status === 'working') return 'По графику';
  if (status === 'off') return 'Выходной';
  return 'Нет графика';
}

function scheduleCellLabel(status: string | null | undefined) {
  if (status === 'working') return 'Раб.';
  if (status === 'off') return 'Вых.';
  return '—';
}

function replaceScheduleRange(current: ScheduleEntry[], incoming: ScheduleEntry[], from: string, to: string) {
  const entries = new Map(
    current
      .filter((entry) => entry.date < from || entry.date > to)
      .map((entry) => [`${entry.userId}:${entry.date}`, entry]),
  );
  for (const entry of incoming) entries.set(`${entry.userId}:${entry.date}`, entry);
  return [...entries.values()].sort((left, right) => left.date.localeCompare(right.date) || left.userId - right.userId);
}

function replaceVacationRange(current: EmployeeVacation[], incoming: EmployeeVacation[], from: string, to: string) {
  return [
    ...current.filter((vacation) => vacation.dateTo < from || vacation.dateFrom > to),
    ...incoming,
  ].sort((left, right) => left.dateFrom.localeCompare(right.dateFrom) || left.id.localeCompare(right.id));
}

function vacationOnDate(vacations: EmployeeVacation[], date: string, userId?: number) {
  return vacations.find((vacation) => (
    vacation.status === 'active'
    && (userId === undefined || vacation.userId === userId)
    && vacation.dateFrom <= date
    && vacation.dateTo >= date
  ));
}

function monthKeyFromDate(date: string) {
  return date.slice(0, 7);
}

function addMonths(monthKey: string, offset: number) {
  const [year, month] = monthKey.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1 + offset, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthTitle(monthKey: string) {
  const [year, month] = monthKey.split('-').map(Number);
  const title = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' }).format(new Date(Date.UTC(year, month - 1, 1)));
  return title.charAt(0).toUpperCase() + title.slice(1);
}

function buildCalendarMonth(monthKey: string) {
  const [year, month] = monthKey.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const startOffset = (first.getUTCDay() + 6) % 7;
  const last = new Date(Date.UTC(year, month, 0));
  const lastOffset = (last.getUTCDay() + 6) % 7;
  const daysInMonth = last.getUTCDate();
  const daysCount = startOffset + daysInMonth + (6 - lastOffset);
  const start = new Date(first);
  start.setUTCDate(first.getUTCDate() - startOffset);

  return Array.from({ length: daysCount }, (_, index) => {
    const day = new Date(start);
    day.setUTCDate(start.getUTCDate() + index);
    return {
      date: day.toISOString().slice(0, 10),
      day: day.getUTCDate(),
      inMonth: day.getUTCMonth() === month - 1,
    };
  });
}

function factTone(status: string | null | undefined) {
  if (status === 'active') return 'employee-material-status employee-material-status-green';
  if (status === 'completed') return 'employee-material-status employee-material-status-green';
  if (status === 'missing_checkout') return 'employee-material-status employee-material-status-amber';
  return 'employee-material-status employee-material-status-slate';
}

function factLabel(status: string | null | undefined) {
  if (status === 'active') return 'Идёт';
  if (status === 'completed') return 'Завершён';
  if (status === 'missing_checkout') return 'Не завершён';
  return 'Не начат';
}

function departmentLabel(department: string | null | undefined) {
  if (department === 'procurement') return 'Закупки';
  if (department === 'wholesale') return 'Опт';
  if (department === 'operations') return 'Операции';
  return 'Розница';
}

function greetingForMoscowTime(now: Date) {
  const minutes = getMoscowMinutes(now);
  if (minutes < 5 * 60) return 'Доброй ночи';
  if (minutes < 12 * 60) return 'Доброе утро';
  if (minutes < 18 * 60) return 'Добрый день';
  return 'Добрый вечер';
}

function initials(name: string) {
  return name
    .split(' ')
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function byName(a: UserSummary, b: UserSummary) {
  return a.name.localeCompare(b.name, 'ru');
}

function formatDuration(ms: number) {
  const safeMs = Math.max(0, ms);
  const totalMinutes = Math.floor(safeMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function minutesToTime(minutes: number | null | undefined) {
  if (minutes === null || minutes === undefined) return 'не указано';
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function plannedTimeLabel(minutes: number | null | undefined) {
  if (minutes === null || minutes === undefined) return 'без времени';
  return minutesToTime(minutes);
}

function shiftTaskStatus(task: ShiftControlTask, now: Date) {
  if (task.status === 'done') return 'done';
  if (task.plannedTimeMinutes !== null && task.plannedTimeMinutes !== undefined && getMoscowMinutes(now) > task.plannedTimeMinutes) {
    return 'overdue';
  }
  return 'pending';
}

function shiftTaskStatusLabel(status: string) {
  if (status === 'done') return 'выполнено';
  if (status === 'overdue') return 'просрочено';
  return 'ожидает';
}

function shiftTaskIcon(task: ShiftControlTask) {
  if (task.category === 'cash') return Banknote;
  if (task.category === 'credit') return BadgePercent;
  if (task.category === 'acquiring') return CreditCard;
  if (task.category === 'opening') return Camera;
  if (task.category === 'handover') return ClipboardCheck;
  if (task.category === 'closing') return Camera;
  return Clock3;
}

function shiftTaskTitle(task: ShiftControlTask) {
  if (task.category === 'cash') {
    if (task.title.includes('Финальная')) return 'Финально пересчитать наличные';
    if (task.title.includes('при входе')) return 'Пересчитать наличные при входе';
    return 'Пересчитать наличные в кассе';
  }
  if (task.category === 'acquiring') return 'Проверка операций терминала';
  if (task.category === 'credit') return task.title.replace('Проверить кредиты и рассрочки', 'Сверить кредиты / рассрочки').replace('Повторно проверить кредиты и рассрочки', 'Повторно сверить кредиты / рассрочки').replace('кредиты и рассрочки', 'кредиты / рассрочки').replace('Кредиты', 'Кредиты / рассрочки');
  if (task.category === 'opening') return 'Чек открытия смены';
  if (task.category === 'closing') return 'Чек закрытия смены';
  return task.title;
}

function shiftTaskIconClass(category: string) {
  if (category === 'cash') return 'bg-green-50 text-green-700 ring-green-100';
  if (category === 'credit') return 'bg-slate-50 text-slate-700 ring-slate-200';
  if (category === 'acquiring') return 'bg-green-50 text-green-700 ring-green-100';
  if (category === 'opening') return 'bg-slate-50 text-slate-700 ring-slate-200';
  if (category === 'handover') return 'bg-amber-50 text-amber-700 ring-amber-100';
  if (category === 'closing') return 'bg-slate-100 text-slate-800 ring-slate-200';
  return 'bg-slate-50 text-primary ring-slate-200';
}

function timeUntilLabel(minutes: number | null | undefined, now: Date) {
  if (minutes === null || minutes === undefined) return 'можно выполнить сейчас';
  const diff = minutes - getMoscowMinutes(now);
  if (diff <= 0) return 'пора выполнить';
  const hours = Math.floor(diff / 60);
  const restMinutes = diff % 60;
  if (hours > 0 && restMinutes > 0) return `через ${hours} ч ${restMinutes} мин`;
  if (hours > 0) return `через ${hours} ч`;
  return `через ${restMinutes} мин`;
}

function primaryTaskTimingLabel(task: ShiftControlTask, now: Date) {
  const status = shiftTaskStatus(task, now);
  if (task.plannedTimeMinutes === null || task.plannedTimeMinutes === undefined) {
    return status === 'overdue' ? 'Просрочено' : 'Можно выполнить сейчас';
  }
  if (status === 'overdue') {
    const overdueMinutes = Math.max(1, getMoscowMinutes(now) - task.plannedTimeMinutes);
    const hours = Math.floor(overdueMinutes / 60);
    const restMinutes = overdueMinutes % 60;
    const duration = hours > 0
      ? `${hours} ч${restMinutes > 0 ? ` ${restMinutes} мин` : ''}`
      : `${restMinutes} мин`;
    return `Просрочено на ${duration}`;
  }
  return `В ${plannedTimeLabel(task.plannedTimeMinutes)} · ${timeUntilLabel(task.plannedTimeMinutes, now)}`;
}

function formatShiftMoney(value: number | null | undefined) {
  if (value === null || value === undefined) return null;
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value);
}

function countWord(count: number, one: string, few: string, many: string) {
  const lastTwo = count % 100;
  const last = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

function formatSchedulePeriod(from: string, to: string) {
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', timeZone: 'UTC',
    ...(from.slice(0, 4) !== to.slice(0, 4) ? { year: 'numeric' as const } : {}),
  }).formatRange(new Date(`${from}T12:00:00Z`), new Date(`${to}T12:00:00Z`));
}

function formatTaskCompletedAt(value: string | Date | null | undefined) {
  if (!value) return null;
  return formatTime(value);
}

function terminalBoundaryTime(value: string | Date | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? formatTime(date) : null;
}

function emptyShiftTaskDraft(task?: ShiftControlTask): ShiftTaskDraft {
  return {
    numericValue: task?.numericValue !== null && task?.numericValue !== undefined ? String(task.numericValue) : '',
    integerValue: task?.integerValue !== null && task?.integerValue !== undefined ? String(task.integerValue) : '',
    booleanValue: task?.booleanValue ?? false,
    comment: task?.comment ?? '',
    terminalReceiptsPhoto: null,
  };
}

function emptyHandoverDraft(): HandoverDraft {
  return {
    personalStatementPhoto: null,
    terminalReceiptsPhoto: null,
    personalCashBalance: '',
    reserveCashBalance: '',
    discrepancyType: '',
    discrepancyAmount: '',
    cashCommentRequired: false,
    terminalHadOperations: '',
    terminalReconciliation: '',
    terminalComment: '',
    hasTbankCredit: '',
    tbankReceiptsPhoto: null,
    tbankTerminalReportPhoto: null,
    tbankTerminalTotal: '',
    zReportPhoto: null,
    encashmentAmount: '',
    encashmentDirection: '',
    encashmentDocumentPhoto: null,
    comment: '',
  };
}

function hasUnsavedHandoverChanges(current: HandoverDraft, saved: HandoverDraft) {
  return (Object.keys(current) as (keyof HandoverDraft)[]).some((key) => current[key] !== saved[key]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizedIssueIds(value: unknown) {
  return Array.isArray(value)
    ? [...new Set(value.map(Number).filter((id) => Number.isInteger(id) && id > 0))].sort((a, b) => a - b)
    : [];
}

function sameIssueIds(left: number[], right: number[]) {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function readEmployeeWorkdaySnapshot(value: unknown): EmployeeWorkdaySnapshot | null {
  if (!isRecord(value)) return null;

  const workDay = value.workDay === null ? null : isRecord(value.workDay) ? (value.workDay as WorkDayEntry) : undefined;
  const unfinishedWorkDay =
    value.unfinishedWorkDay === null ? null : isRecord(value.unfinishedWorkDay) ? (value.unfinishedWorkDay as WorkDayEntry) : undefined;
  const shiftControl = value.shiftControl;

  if (workDay === undefined || unfinishedWorkDay === undefined || !Array.isArray(value.departmentWorkdays) || !isRecord(shiftControl) || !Array.isArray(shiftControl.tasks) || !Array.isArray(value.cashOperations) || !Array.isArray(value.requiredIssues) || !Array.isArray(value.paymentChecks)) {
    return null;
  }

  const run = shiftControl.run === null ? null : isRecord(shiftControl.run) ? (shiftControl.run as ShiftControlRun) : undefined;
  if (run === undefined) return null;

  return {
    workDay,
    unfinishedWorkDay,
    departmentWorkdays: value.departmentWorkdays as DepartmentWorkdayPresence[],
    departmentVacations: Array.isArray(value.departmentVacations) ? value.departmentVacations as EmployeeVacation[] : [],
    shiftControl: {
      run,
      tasks: shiftControl.tasks as ShiftControlTask[],
    },
    cashOperations: value.cashOperations as CashOperation[],
    requiredIssues: value.requiredIssues as RequiredWorkdayIssue[],
    paymentChecks: value.paymentChecks as OpenPaymentCheck[],
    closeExceptionRequest: value.closeExceptionRequest === null ? null : isRecord(value.closeExceptionRequest) ? value.closeExceptionRequest as WorkdayCloseException : null,
    cashEncashmentExceptionRequest: value.cashEncashmentExceptionRequest === null ? null : isRecord(value.cashEncashmentExceptionRequest) ? value.cashEncashmentExceptionRequest as WorkdayCloseException : null,
    shiftCorrection: isRecord(value.shiftCorrection) && typeof value.shiftCorrection.canCorrect === 'boolean' && Array.isArray(value.shiftCorrection.allowedShiftCodes)
      ? value.shiftCorrection as ShiftCorrectionState
      : { canCorrect: false, allowedShiftCodes: [], hint: '' },
  };
}

function readRecord(value: unknown, key: string) {
  return isRecord(value) && isRecord(value[key]) ? (value[key] as Record<string, unknown>) : null;
}

function hasTaskPhoto(task: ShiftControlTask, key: string) {
  const photos = readRecord(task.handoverData, 'photos');
  return Boolean(photos?.[key]);
}

function readSavedPhoto(value: unknown, key: string): HandoverSavedPhoto | null {
  const photos = readRecord(value, 'photos');
  const photo = photos?.[key];
  return isRecord(photo) ? { storagePath: typeof photo.storagePath === 'string' ? photo.storagePath : undefined, originalName: typeof photo.originalName === 'string' ? photo.originalName : undefined } : null;
}

function isHandoverFile(value: HandoverPhotoValue): value is File {
  return typeof File !== 'undefined' && value instanceof File;
}

function hasHandoverPhoto(value: HandoverPhotoValue) {
  return Boolean(value && (isHandoverFile(value) || value.storagePath));
}

function stringFromUnknown(value: unknown) {
  return value === null || value === undefined ? '' : String(value);
}

function booleanDraftValue(value: unknown): '' | 'yes' | 'no' {
  if (value === true) return 'yes';
  if (value === false) return 'no';
  return '';
}

function draftFromHandoverData(data: unknown): HandoverDraft {
  const draft = emptyHandoverDraft();
  const personalCash = readRecord(data, 'personalCash');
  const reserveCash = readRecord(data, 'reserveCash');
  const storeClosing = readRecord(data, 'storeClosing');
  if (personalCash) {
    draft.personalCashBalance = stringFromUnknown(personalCash.cashBalance);
    draft.discrepancyType = ['none', 'surplus', 'shortage'].includes(String(personalCash.discrepancyType)) ? String(personalCash.discrepancyType) as HandoverDraft['discrepancyType'] : '';
    draft.discrepancyAmount = stringFromUnknown(personalCash.discrepancyAmount);
    draft.cashCommentRequired = false;
    draft.hasTbankCredit = booleanDraftValue(personalCash.hasTbankCredit);
    draft.encashmentAmount = stringFromUnknown(personalCash.encashmentAmount);
    draft.encashmentDirection = personalCash.encashmentDirection === 'phone_reserve' || personalCash.encashmentDirection === 'deposit_safe'
      ? personalCash.encashmentDirection
      : '';
  }
  if (reserveCash) {
    draft.reserveCashBalance = stringFromUnknown(reserveCash.cashBalance);
  }
  if (storeClosing) {
    draft.hasTbankCredit = booleanDraftValue(storeClosing.hasTbankCredit);
    draft.tbankTerminalTotal = stringFromUnknown(storeClosing.tbankTerminalTotal);
  }
  const terminalCheck = readRecord(data, 'terminalCheck');
  if (terminalCheck) {
    draft.terminalHadOperations = booleanDraftValue(terminalCheck.hadOperations);
    draft.terminalReconciliation = terminalCheck.reconciliation === 'matched' || terminalCheck.reconciliation === 'discrepancy'
      ? terminalCheck.reconciliation
      : '';
    draft.terminalComment = typeof terminalCheck.comment === 'string' ? terminalCheck.comment : '';
  }
  if (isRecord(data) && typeof data.comment === 'string') draft.comment = data.comment;
  draft.personalStatementPhoto = readSavedPhoto(data, 'personalStatement');
  draft.terminalReceiptsPhoto = readSavedPhoto(data, 'terminalReceipts');
  draft.tbankReceiptsPhoto = readSavedPhoto(data, 'tbankReceipts');
  draft.tbankTerminalReportPhoto = readSavedPhoto(data, 'tbankTerminalReport');
  draft.zReportPhoto = readSavedPhoto(data, 'zReport');
  draft.encashmentDocumentPhoto = readSavedPhoto(data, 'encashmentDocument');
  return draft;
}

function parseMoneyInput(value: string) {
  if (!value.trim()) return null;
  const number = Number(value.replace(',', '.'));
  return Number.isFinite(number) ? number : null;
}

function readIntegerFromDraft(value: string) {
  if (!value.trim()) return null;
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : null;
}

function acquiringResultLabel(integerValue: number | null | undefined, numericValue: number | null | undefined) {
  if (integerValue === 0) return 'новых операций терминала не было';
  if (integerValue === 1) return 'операции терминала сверены';
  if (integerValue === 2) return 'есть расхождение по операциям терминала';
  if (numericValue !== null && numericValue !== undefined) return 'операции терминала сверены';
  return 'результат сверки не указан';
}

function creditResultLabel(integerValue: number | null | undefined) {
  if (integerValue === 0) return 'операций Т-Банка не было';
  if (integerValue === 1) return 'проверка Т-Банка выполнена';
  if (integerValue === 2) return 'есть проблема по операциям Т-Банка';
  return 'результат сверки не указан';
}

function isStoreClosingShift(shiftCode: string | null | undefined) {
  return shiftCode === '11_20' || shiftCode === '09_20';
}

function cashOperationDirectionLabel(direction: CashOperation['direction']) {
  if (direction === 'phone_reserve') return 'в резерв';
  return 'в депозитный сейф';
}

function formatCashOperationAmount(amount: number) {
  return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(amount)} ₽`;
}

function shiftLabel(code: string) {
  const shift = shiftOptions.find((option) => option.code === code);
  if (!shift) return 'не выбрана';
  return shift.code === 'other' ? 'Другая смена' : shift.label;
}

function taskCountWord(count: number) {
  const lastTwo = count % 100;
  const last = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return 'задач';
  if (last === 1) return 'задача';
  if (last >= 2 && last <= 4) return 'задачи';
  return 'задач';
}

function remainingTasksLabel(count: number) {
  return count === 1 ? 'Осталась 1 задача' : `Осталось ${count} ${taskCountWord(count)}`;
}

function getElapsed(workDay: WorkDayEntry | null, now: Date) {
  if (!workDay) return 0;
  const start = new Date(workDay.startedAt).getTime();
  const end = workDay.endedAt ? new Date(workDay.endedAt).getTime() : now.getTime();
  return Math.max(0, end - start);
}

function DetailItem({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className='employee-material-subcard rounded-lg bg-white/80 px-2.5 py-1.5 ring-1 ring-slate-200/80'>
      <p className='text-xs font-extrabold uppercase text-slate-400'>{label}</p>
      <p className='mt-0.5 text-sm font-extrabold text-slate-950'>{value}</p>
    </div>
  );
}

function ColleaguesGlyph() {
  return (
    <span className='flex h-8 w-8 items-center justify-center' aria-hidden='true'>
      <Users className='pwa-studio-only h-6 w-6' style={{ display: 'none' }} strokeWidth={1.8} />
      <svg className='pwa-studio-hide h-7 w-7' viewBox='0 0 28 28' fill='none' aria-hidden='true'>
        <circle cx='11' cy='9' r='4' fill='var(--portal-brand-strong)' />
        <path d='M3.8 22.2c0-4.2 3.2-6.4 7.2-6.4s7.2 2.2 7.2 6.4v.6H3.8v-.6Z' fill='var(--portal-brand-strong)' />
        <circle cx='20.8' cy='11.2' r='3' fill='var(--portal-brand-colleague-blue)' />
        <path d='M18.4 18c3.5-.2 6 1.7 6 4.6H20c0-1.9-.6-3.4-1.6-4.6Z' fill='var(--portal-brand-colleague-blue)' />
      </svg>
    </span>
  );
}

function DepositSafeGlyph() {
  return (
    <svg viewBox='0 0 32 32' className='h-7 w-7' aria-hidden='true'>
      <rect x='2.8' y='4' width='26.4' height='24' rx='5' fill='#68ce4f' />
      <rect x='6.1' y='7.3' width='19.8' height='17.4' rx='3' fill='#d9f2d3' />
      <circle cx='11.9' cy='16.2' r='3.9' fill='#68ce4f' />
      <path d='M11.9 16.2V12.3a3.9 3.9 0 0 1 3.9 3.9Z' fill='#278f18' />
      <rect x='11.9' y='15.55' width='4.5' height='1.3' rx='0.65' fill='#278f18' />
      <circle cx='15.6' cy='11.7' r='1.15' fill='#68ce4f' />
      <rect x='17.1' y='10.4' width='6.2' height='11.2' rx='1.4' fill='#278f18' />
      <g fill='#f7fff4'>
        <rect x='18.25' y='11.8' width='1.35' height='1.35' rx='0.3' />
        <rect x='20.75' y='11.8' width='1.35' height='1.35' rx='0.3' />
        <rect x='18.25' y='14.5' width='1.35' height='1.35' rx='0.3' />
        <rect x='20.75' y='14.5' width='1.35' height='1.35' rx='0.3' />
        <rect x='18.25' y='17.2' width='1.35' height='1.35' rx='0.3' />
        <rect x='20.75' y='17.2' width='1.35' height='1.35' rx='0.3' />
      </g>
      <rect x='26.2' y='9.1' width='1.6' height='4.7' rx='0.8' fill='#278f18' />
      <rect x='26.2' y='18.2' width='1.6' height='4.7' rx='0.8' fill='#278f18' />
    </svg>
  );
}

function ColleagueGroup({
  title,
  people,
  tone,
  emptyLabel = 'Нет сотрудников',
  displayName,
  detail,
}: {
  title: string;
  people: UserSummary[];
  tone: 'green' | 'slate' | 'amber';
  emptyLabel?: string;
  displayName: (person: UserSummary) => string;
  detail?: (person: UserSummary) => string | null;
}) {
  const dotClass = tone === 'green' ? 'employee-material-status-dot-green' : tone === 'amber' ? 'employee-material-status-dot-amber' : 'employee-material-status-dot-slate';

  return (
    <section data-colleague-group={title} className={cn('employee-material-subcard rounded-lg bg-white/90 p-2 ring-1 ring-slate-200/80', `employee-material-colleague-group-${tone}`)}>
      <div className={cn('flex items-center justify-between gap-3', people.length > 0 && 'mb-1.5')}>
        <div className='flex items-center gap-2'>
          <span className={cn('employee-material-status-dot', dotClass)} />
          <h3 className='text-sm font-extrabold text-slate-950'><span className='pwa-studio-hide'>{title}</span><span className='pwa-studio-only' style={{ display: 'none' }}>{title === 'Ещё не начали смену' ? 'По графику сегодня' : title}</span></h3>
        </div>
        {people.length === 0 && <span className='pwa-colleague-count text-xs font-extrabold text-slate-400'><span className='pwa-copper-hide'>{emptyLabel}</span><span className='pwa-copper-only' style={{ display: 'none' }}>0</span></span>}
      </div>
      {title === 'Ещё не начали смену' && <p className='pwa-studio-only pwa-group-context' style={{ display: 'none' }}>Запланированы на сегодня</p>}
      {people.length ? (
        <div className='grid gap-1.5'>
          {people.map((person) => {
            const personDetail = detail?.(person);
            return (
              <div key={person.id} className='employee-material-person flex min-h-10 items-center rounded-lg bg-slate-50 px-2.5 py-1.5'>
                <span className='pwa-composition-only pwa-composition-person-avatar' style={{ display: 'none' }} aria-hidden='true'>{person.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('')}</span>
                <span className='pwa-colleague-row flex min-w-0 flex-1 flex-col'>
                  <span className='truncate text-sm font-extrabold text-slate-900'>{displayName(person)}</span>
                  {personDetail && <>
                    <span className='pwa-studio-hide mt-0.5 truncate text-[11px] font-semibold text-slate-500'>{personDetail}</span>
                    {personDetail !== 'По графику работает сегодня' && <span className='pwa-studio-only pwa-colleague-detail' style={{ display: 'none' }}>{personDetail.replace('Смена по плану: ', 'План: ').replace(/^Смена /, '')}</span>}
                  </>}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

export function EmployeeTodayClient({
  cashMetadataFirstEnabled = true,
  payrollEnabled = false,
  payrollPaidHistory = false,
  retailPromoParticipant = false,
  user,
  today: initialToday,
  initialScheduleMonth,
  ownSchedule,
  departmentSchedule,
  departmentUsers,
  departmentWorkdays,
  todayWorkDay,
  unfinishedWorkDay,
  shiftControl,
  cashOperations,
  requiredIssues,
  paymentChecks,
  closeExceptionRequest,
  cashEncashmentExceptionRequest,
  shiftCorrection,
  ownVacations = [],
  departmentVacations = [],
}: Props) {
  const appSetupProposal = useAppSetupProposal();
  const [today, setToday] = useState(initialToday);
  useEffect(() => setToday(initialToday), [initialToday]);
  const [expenseSnapshot, setExpenseSnapshot] = useState<EmployeeExpenseSnapshot>({ state: 'unavailable', checkedAt: null, pending: [], payable: [] });
  const preview = useEmployeePreview();
  const request = preview?.request ?? employeeObservedFetch;
  const router = useRouter();
  const searchParams = useSearchParams();
  const paletteClass = {
    indigo: 'portal-palette-indigo',
    cobalt: 'portal-palette-cobalt',
    plum: 'portal-palette-plum',
    refined: 'portal-palette-refined',
    azure: 'portal-palette-azure',
    mobo: 'portal-palette-mobo',
    'mobo-type': 'portal-palette-mobo portal-typography-refined',
  }[searchParams.get('palette') ?? ''] ?? 'portal-palette-mobo portal-typography-refined';

  const mobileNavigation = useProcurementMobileNavigation();
  const [localTab, setLocalTab] = useState<Tab>(() => initialEmployeeSection(searchParams.get('tab'), payrollEnabled));
  const activeTab: Tab = mobileNavigation && mobileNavigation.active !== 'procurement' ? mobileNavigation.active : localTab;
  const selectMobile = mobileNavigation?.select;
  const setActiveTab = useCallback((tab: Tab) => {
    setLocalTab(tab);
    if (tab === 'day' || tab === 'schedule') selectMobile?.(tab, true);
  }, [selectMobile]);
  useEffect(()=>{
    if(!preview?.followScreen)return;
    const observed=preview.deviceSnapshot?.connections.find(c=>c.id===preview.deviceSnapshot?.selectedId);
    const section=observed?.live?observed.runtime?.screen?.section:null;
    if(section==='day'||section==='schedule'||section==='payroll'&&payrollEnabled){setActiveTab(section);}
  },[preview?.followScreen,preview?.deviceSnapshot,setActiveTab,payrollEnabled]);
  const workdayVisible = !mobileNavigation || mobileNavigation.active !== 'procurement';
  useEmployeeActivityVisit(!workdayVisible ? null : activeTab === 'payroll' || activeTab === 'schedule' ? null : activeTab === 'attention' ? 'notifications' : activeTab);
  const [prestartColleaguesOpen, setPrestartColleaguesOpen] = useState(false);
  const [dayOutcomes, setDayOutcomes] = useState<Array<{ date: string; status: 'working' | 'off' | 'vacation' }>>([]);
  const [ownScheduleState, setOwnScheduleState] = useState(ownSchedule);
  const [departmentScheduleState, setDepartmentScheduleState] = useState(departmentSchedule);
  const [ownVacationsState, setOwnVacationsState] = useState(ownVacations);
  const [departmentVacationsState, setDepartmentVacationsState] = useState(departmentVacations);
  const [departmentWorkdaysState, setDepartmentWorkdaysState] = useState(departmentWorkdays);
  const [workDay, setWorkDay] = useState(todayWorkDay);
  const [unfinished, setUnfinished] = useState(unfinishedWorkDay);
  const [shiftControlState, setShiftControlState] = useState(shiftControl);
  usePublishWorkdayReminder({ workDay, unfinishedWorkDay: unfinished, shiftControl: shiftControlState });
  const [cashOperationsState, setCashOperationsState] = useState(cashOperations);
  const [requiredIssuesState, setRequiredIssuesState] = useState(requiredIssues);
  const [paymentChecksState, setPaymentChecksState] = useState(paymentChecks);
  const [closeExceptionRequestState, setCloseExceptionRequestState] = useState(closeExceptionRequest);
  const [cashEncashmentExceptionRequestState, setCashEncashmentExceptionRequestState] = useState(cashEncashmentExceptionRequest);
  const [deviationSheetKind, setDeviationSheetKind] = useState<WorkdayDeviationKind | null>(null);
  const [deviationReason, setDeviationReason] = useState('');
  const [deviationComment, setDeviationComment] = useState('');
  const [earlyFinishTime, setEarlyFinishTime] = useState('16:30');
  const latePromptWorkdayIdRef = useRef<number | null>(null);
  const [shiftCorrectionState, setShiftCorrectionState] = useState<ShiftCorrectionState>(shiftCorrection ?? { canCorrect: false, allowedShiftCodes: [], hint: '' });
  const [closeBlocked, setCloseBlocked] = useState(false);
  const [closeBlockedSheetOpen, setCloseBlockedSheetOpen] = useState(false);
  const [closeResolutionOpen, setCloseResolutionOpen] = useState(false);
  const kkmCompletionErrorRef = useRef<number|null>(null);
  const kkmPhotoRetry = useRef<{taskId:number;file:File}|null>(null);
  const [kkmConfirmationSavingMethod,setKkmConfirmationSavingMethod] = useState<'photo'|'not_printed'|null>(null);
  const [closeResolutionPath, setCloseResolutionPath] = useState<'photo' | 'technical' | null>('photo');
  const [closeExceptionReason, setCloseExceptionReason] = useState('');
  const [closeExceptionComment, setCloseExceptionComment] = useState('');
  const [cashEncashmentExceptionReason, setCashEncashmentExceptionReason] = useState('');
  const [cashEncashmentExceptionComment, setCashEncashmentExceptionComment] = useState('');
  const [showCashEncashmentExceptionForm, setShowCashEncashmentExceptionForm] = useState(false);
  const [encashmentDetailsOpen, setEncashmentDetailsOpen] = useState(false);
  const [encashmentResumePending, setEncashmentResumePending] = useState(false);
  const [cashOperationDraft, setCashOperationDraft] = useState<CashOperationDraft>({ direction: null, amount: '', comment: '', idempotencyKey: '' });
  const [cashFormFocused, setCashFormFocused] = useState(false);
  const [selectedShift, setSelectedShift] = useState('');
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const qrPhotoRef = useRef<WorkdayQrPhotoHandle>(null);
  const [qrDepartmentConfirmed, setQrDepartmentConfirmed] = useState<string | null>(null);
  const [workdayStartIntentId, setWorkdayStartIntentId] = useState<string | null>(null);
  const [startShiftCodes, setStartShiftCodes] = useState<string[] | null>(null);
  const [recommendedStartShiftCodes, setRecommendedStartShiftCodes] = useState<string[]>([]);
  const [startRecommendationHint, setStartRecommendationHint] = useState('');
  const [shiftSelectionHint, setShiftSelectionHint] = useState('Выберите свою смену на сегодня.');
  const [shiftCorrectionOpen, setShiftCorrectionOpen] = useState(false);
  const [mineShiftOpen, setMineShiftOpen] = useState(false);
  const [mineShiftOptions, setMineShiftOptions] = useState<Array<{ code: string; label: string; endMinutes: number }> | null>(null);
  const [mineShiftPick, setMineShiftPick] = useState<string | null>(null);
  const [mineShiftError, setMineShiftError] = useState('');
  const [mineHint, setMineHint] = useState<{ kind: 'colleague_left'; colleagueName: string; toShiftCode: string; endMinutes: number } | null>(null);
  const [liveShiftOptions, setLiveShiftOptions] = useState<Array<{ code: string; label: string; endMinutes: number }>>([]);
  const [shiftPromptDismissed, setShiftPromptDismissedState] = useState(false);
  useEffect(() => {
    try { setShiftPromptDismissedState(localStorage.getItem(`mobo-shift-hint-off:${today}`) === '1'); } catch { /* optional */ }
  }, [today]);
  const setShiftPromptDismissed = (value: boolean) => {
    setShiftPromptDismissedState(value);
    try { if (value) localStorage.setItem(`mobo-shift-hint-off:${today}`, '1'); } catch { /* optional */ }
  };
  const [shiftCorrectionCodes, setShiftCorrectionCodes] = useState<string[]>([]);
  const [shiftCorrectionHint, setShiftCorrectionHint] = useState('');
  const [shiftPickerOpen, setShiftPickerOpen] = useState(false);
  const [comment, setComment] = useState('');
  const [staleCloseReason, setStaleCloseReason] = useState('');
  const [staleCloseComment, setStaleCloseComment] = useState('');
  const [staleCloseOpen, setStaleCloseOpen] = useState(false);
  const [scheduleMode, setScheduleMode] = useState<ScheduleMode>('month');
  const [calendarMonth, setCalendarMonth] = useState(monthKeyFromDate(today));
  const [selectedScheduleDate, setSelectedScheduleDate] = useState(today);
  useEmployeePeriodView('schedule_view', scheduleMode === 'month' ? calendarMonth : selectedScheduleDate, workdayVisible && activeTab === 'schedule');
  const scheduleAuditSeen = useRef('');
  useEffect(() => { if (activeTab !== 'schedule') scheduleAuditSeen.current = ''; }, [activeTab]);
  const [editingScheduleDate, setEditingScheduleDate] = useState<string | null>(null);
  // Approved 2026-11-08: one weekly question replaces the month calendar as the reminder target.
  const [weekSheetOpen, setWeekSheetOpen] = useState(false);
  const [weekSheetSaving, setWeekSheetSaving] = useState(false);
  const [weekSheetError, setWeekSheetError] = useState('');
  const [pendingMonthBulk, setPendingMonthBulk] = useState(false);
  const [pushAskOpen, setPushAskOpen] = useState(false);
  const [bulkScheduleMode, setBulkScheduleMode] = useState(false);
  const [bulkOriginalStatuses, setBulkOriginalStatuses] = useState<Record<string, BulkScheduleStatus | null>>({});
  const [bulkScheduleDraft, setBulkScheduleDraft] = useState<Record<string, BulkScheduleStatus>>({});
  const [bulkScheduleTool, setBulkScheduleTool] = useState<BulkScheduleStatus>('working');
  const [bulkScheduleConfirmOpen, setBulkScheduleConfirmOpen] = useState(false);
  const [bulkScheduleExitConfirmOpen, setBulkScheduleExitConfirmOpen] = useState(false);
  const [loadedScheduleMonths, setLoadedScheduleMonths] = useState<Set<string>>(() => new Set(initialScheduleMonth ? [initialScheduleMonth] : []));
  const [loadingScheduleMonth, setLoadingScheduleMonth] = useState<string | null>(null);
  const [pendingScheduleChange, setPendingScheduleChange] = useState<PendingScheduleChange | null>(null);
  const [vacationEditorOpen, setVacationEditorOpen] = useState(false);
  const [editingVacation, setEditingVacation] = useState<EmployeeVacation | null>(null);
  const [vacationFrom, setVacationFrom] = useState(today);
  const [vacationTo, setVacationTo] = useState(today);
  const [replacementRequestDates, setReplacementRequestDates] = useState<Set<string>>(() => new Set());
  const [openShiftTaskId, setOpenShiftTaskId] = useState<number | null>(null);
  const checklistSaveSucceededRef = useRef(false);
  const checklistReturnFrameRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (openShiftTaskId === null) return;
    if (checklistReturnFrameRef.current !== null) cancelAnimationFrame(checklistReturnFrameRef.current);
    const body = document.body;
    const root = document.documentElement;
    const savedY = window.scrollY;
    const savedX = window.scrollX;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previous = { position: body.style.position, top: body.style.top, left: body.style.left, width: body.style.width, anchor: root.style.overflowAnchor };
    checklistSaveSucceededRef.current = false;
    root.style.overflowAnchor = 'none';
    body.style.position = 'fixed';
    body.style.top = `-${savedY}px`;
    body.style.left = `-${savedX}px`;
    body.style.width = '100%';
    return () => {
      const saved = checklistSaveSucceededRef.current;
      body.style.position = previous.position;
      body.style.top = previous.top;
      body.style.left = previous.left;
      body.style.width = previous.width;
      window.scrollTo({ left: savedX, top: savedY, behavior: 'instant' });
      root.style.overflowAnchor = previous.anchor;
      checklistReturnFrameRef.current = requestAnimationFrame(() => {
        checklistReturnFrameRef.current = null;
        if (!saved) {
          if (trigger?.isConnected) trigger.focus({ preventScroll: true });
          return;
        }
        const checklist = document.getElementById('pwa-current-action');
        if (!checklist) return;
        checklist.focus({ preventScroll: true });
        const rect = checklist.getBoundingClientRect();
        const nav = document.querySelector('.employee-material-nav')?.getBoundingClientRect();
        const visibleBottom = Math.min(window.innerHeight, nav?.top ?? window.innerHeight);
        const target = checklistScrollTarget(window.scrollY, rect.top, rect.bottom, visibleBottom);
        if (target !== null) window.scrollTo({ top: target, behavior: 'instant' });
      });
    };
  }, [openShiftTaskId]);
  useLayoutEffect(() => () => {
    if (checklistReturnFrameRef.current !== null) cancelAnimationFrame(checklistReturnFrameRef.current);
  }, []);
  const [editingShiftTaskId, setEditingShiftTaskId] = useState<number | null>(null);
  const [shiftTaskDrafts, setShiftTaskDrafts] = useState<Record<number, ShiftTaskDraft>>({});
  const [shiftTaskErrors, setShiftTaskErrors] = useState<Record<number, Record<string, string>>>({});
  const [showFullShiftPlan, setShowFullShiftPlan] = useState(false);
  const [shiftPlanInteraction, setShiftPlanInteraction] = useState(0);
  const [activeHandoverTaskId, setActiveHandoverTaskId] = useState<number | null>(null);
  const [handoverStep, setHandoverStep] = useState(0);
  const [handoverAttemptedStep, setHandoverAttemptedStep] = useState<string | null>(null);
  const [handoverSaveError, setHandoverSaveError] = useState('');
  const handoverAuditAttempt = useRef<string | undefined>(undefined);
  const [isHandoverKkmCheckPending, setIsHandoverKkmCheckPending] = useState(false);
  const [handoverExternalCashIds, setHandoverExternalCashIds] = useState('');
  const [handoverDraft, setHandoverDraft] = useState<HandoverDraft>(() => emptyHandoverDraft());
  const [handoverSavedDraft, setHandoverSavedDraft] = useState<HandoverDraft>(() => emptyHandoverDraft());
  const [handoverExitPromptOpen, setHandoverExitPromptOpen] = useState(false);
  const [openingPhotoTaskId, setOpeningPhotoTaskId] = useState<number | null>(null);
  const [openingPhotoFile, setOpeningPhotoFile] = useState<File | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const auditedErrorMessage=useRef<string|null>(null);
  function setAuditedError(message:string){auditedErrorMessage.current=message;setError(message);}
  const [isSaving, setIsSaving] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [cashOutboxCount, setCashOutboxCount] = useState(0);
  const [cashPhotoOutboxCount, setCashPhotoOutboxCount] = useState(0);
  const [cashVolatilePhotoCount, setCashVolatilePhotoCount] = useState(0);
  const [cashStorageUnavailable, setCashStorageUnavailable] = useState(false);
  const [cashDuplicateItem, setCashDuplicateItem] = useState<EmployeeCashOutboxItem | null>(null);
  const [cashPhotoUploaded, setCashPhotoUploaded] = useState(false);
  const cashTransferInFlightRef = useRef(false);
  const cashRetryAfterRef = useRef(0);
  const cashRetryDelayRef = useRef(0);
  const [cashOutboxSyncing, setCashOutboxSyncing] = useState(false);
  const [cashOutboxError, setCashOutboxError] = useState('');
  const [now, setNow] = useState<Date | null>(null);
  const workdaySyncAbortRef = useRef<AbortController | null>(null);
  const workdaySyncInFlightRef = useRef(false);
  const approvedCashExceptionAutoFinishRef = useRef<string | null>(null);
  const approvedRequiredIssuesAutoFinishRef = useRef<string | null>(null);
  const cashOutboxSyncingRef = useRef(false);
  const cashFormHiddenAtRef = useRef<number | null>(null);
  const cashPhotoPickerActiveRef = useRef(false);
  const cashPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const retailCashMode = usesRetailCashHandover(user);
  const checkBeforeCashCount = useEmployeeAppUpdate(() =>
    isSaving ? 'saving' : uploadProgress !== null || cashPhotoPickerActiveRef.current ? 'upload'
    : cashOutboxSyncing || cashOutboxSyncingRef.current || cashOutboxCount > 0 || hasVolatileEmployeeCashPhoto(user.id) ? 'unsent'
    : activeTab !== 'day' ? 'safe_screen' :
    activeTab === 'day' && isOnline && !isSaving && uploadProgress === null
    && !cashOutboxSyncing && !cashOutboxSyncingRef.current && cashOutboxCount === 0
    && !cashPhotoPickerActiveRef.current && !cashOperationDraft.direction && !cashFormFocused
    && !qrScannerOpen && !shiftPickerOpen && !shiftCorrectionOpen
    && !qrDepartmentConfirmed && !workdayStartIntentId
    && !staleCloseOpen && !deviationSheetKind && !closeResolutionOpen && !closeBlockedSheetOpen
    && !showCashEncashmentExceptionForm && !encashmentDetailsOpen && !encashmentResumePending
    && openShiftTaskId === null && editingShiftTaskId === null && activeHandoverTaskId === null
    && !handoverExitPromptOpen && !isHandoverKkmCheckPending
    && !hasUnsavedHandoverChanges(handoverDraft, handoverSavedDraft)
    && !Object.entries(shiftTaskDrafts).some(([id, draft]) => {
      const saved = emptyShiftTaskDraft(shiftControlState.tasks.find(task => task.id === Number(id)));
      return (Object.keys(saved) as (keyof ShiftTaskDraft)[]).some(key => draft[key] !== saved[key]);
    })
    && openingPhotoTaskId === null && !openingPhotoFile
    && !bulkScheduleMode && !bulkScheduleConfirmOpen && !bulkScheduleExitConfirmOpen
    && !editingScheduleDate && !pendingScheduleChange && !vacationEditorOpen
    && !comment.trim() && !message && !error,
    !preview,
    retailCashMode,
  );

  useEffect(() => {
    if (!preview) return;
    const blockFile = (event: MouseEvent) => {
      if (event.target instanceof HTMLInputElement && event.target.type === 'file') { event.preventDefault(); event.stopImmediatePropagation(); preview.blocked(); }
    };
    document.addEventListener('click', blockFile, true);
    return () => document.removeEventListener('click', blockFile, true);
  }, [preview]);

  const initialRenderNow = useMemo(() => new Date(`${today}T00:00:00+03:00`), [today]);
  const displayNow = now ?? initialRenderNow;

  useEffect(() => {
    if (preview) return;
    const startNotice = window.sessionStorage.getItem('workdayStartNotice');
    if (startNotice) {
      window.sessionStorage.removeItem('workdayStartNotice');
      setMessage(startNotice);
    }
  }, []);

  useEffect(() => {
    const hasActiveWorkDay = Boolean(workDay && workDay.status !== 'completed' && !workDay.endedAt);
    const needsCurrentTime = hasActiveWorkDay || (!workDay && !unfinished);
    if (activeTab !== 'day' || !needsCurrentTime) return;
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, [activeTab, unfinished, workDay]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => {
      setMessage('');
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [message]);

  useEffect(() => {
    const protectFirstPhoto = (event: BeforeUnloadEvent) => {
      if (!hasVolatileEmployeeCashPhoto(user.id)) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', protectFirstPhoto);
    return () => window.removeEventListener('beforeunload', protectFirstPhoto);
  }, [user.id]);

  useEffect(() => {
    if (cashVolatilePhotoCount > 0 && !cashOperationDraft.direction) {
      document.getElementById('cash-photo-not-saved')?.scrollIntoView({ block: 'nearest' });
    }
  }, [cashVolatilePhotoCount, cashOperationDraft.direction]);

  useEffect(() => {
    if (!cashOperationDraft.direction || cashOperationDraft.amount.trim() || cashOperationDraft.comment.trim() || cashFormFocused || isSaving) return;
    const timer = window.setTimeout(() => {
      if (cashPhotoPickerActiveRef.current) return;
      workflowEvent('cash_form','reset_by_app',undefined,undefined,cashOperationDraft.idempotencyKey||undefined);
      setCashOperationDraft({ direction: null, amount: '', comment: '', idempotencyKey: '' });
    }, EMPTY_CASH_FORM_IDLE_MS);
    return () => window.clearTimeout(timer);
  }, [cashOperationDraft.direction, cashOperationDraft.amount, cashOperationDraft.comment, cashFormFocused, isSaving]);

  useEffect(() => {
    if (!showFullShiftPlan || activeTab !== 'day' || openShiftTaskId !== null || editingShiftTaskId !== null || activeHandoverTaskId !== null || isSaving) return;
    const timer = window.setTimeout(() => setShowFullShiftPlan(false), OTHER_TASKS_IDLE_MS);
    return () => window.clearTimeout(timer);
  }, [showFullShiftPlan, activeTab, openShiftTaskId, editingShiftTaskId, activeHandoverTaskId, isSaving, shiftPlanInteraction]);

  useEffect(() => {
    if (activeTab !== 'day') setShowFullShiftPlan(false);
  }, [activeTab]);

  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState === 'hidden') {
        cashFormHiddenAtRef.current = Date.now();
        return;
      }
      const hiddenAt = cashFormHiddenAtRef.current;
      if (hiddenAt === null || cashPhotoPickerActiveRef.current) return;
      cashFormHiddenAtRef.current = null;
      if (!cashOperationDraft.direction || isSaving || Date.now() - hiddenAt < CASH_FORM_BACKGROUND_RESET_MS) return;
      workflowEvent('cash_form','reset_by_app',undefined,undefined,cashOperationDraft.idempotencyKey||undefined);
      setCashOperationDraft({ direction: null, amount: '', comment: '', idempotencyKey: '' });
      setCashFormFocused(false);
      setMessage('Незавершённая инкассация сброшена. Деньги не учтены.');
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    return () => {
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
    };
  }, [cashOperationDraft.direction, isSaving]);

  useEffect(() => {
    const input = cashPhotoInputRef.current;
    if (!input) return;
    const onCancel = () => handleCashPhotoPickerReturn(null);
    input.addEventListener('cancel', onCancel);
    return () => input.removeEventListener('cancel', onCancel);
  }, [cashOperationDraft.direction]);

  const dates = useMemo(() => buildDateRange(today, 31), [today]);
  const previewDates = dates.slice(0, 7);
  const ownScheduleByDate = useMemo(() => new Map(ownScheduleState.map((entry) => [entry.date, entry])), [ownScheduleState]);
  const departmentScheduleByDate = useMemo(() => {
    const groups = new Map<string, ScheduleEntry[]>();
    for (const entry of departmentScheduleState) {
      const list = groups.get(entry.date) ?? [];
      list.push(entry);
      groups.set(entry.date, list);
    }
    return groups;
  }, [departmentScheduleState]);
  const ownVacationForDate = useCallback((date: string) => vacationOnDate(ownVacationsState, date, user.id), [ownVacationsState, user.id]);
  const departmentVacationForDate = useCallback((date: string, userId: number) => vacationOnDate(departmentVacationsState, date, userId), [departmentVacationsState]);

  const openScheduleReminder = useCallback((requestedDate: string, _editSingleDay = false) => {
    // Approved 2026-11-08: every schedule reminder (plashka, bell, push, guide) opens
    // the weekly sheet. The month stays one tap away inside it.
    void requestedDate;
    setWeekSheetError('');
    setWeekSheetOpen(true);
  }, []);
  const openedScheduleQuery = useRef<string | null>(null);
  useEffect(() => {
    if (searchParams.get('tab') !== 'schedule') { openedScheduleQuery.current = null; return; }
    if (mobileNavigation && !searchParams.has('date') && !searchParams.has('edit')) return;
    const key = searchParams.toString();
    if (openedScheduleQuery.current === key) return;
    openedScheduleQuery.current = key;
    const requestedDate = searchParams.get('date');
    const editSingleDay = searchParams.get('edit') === '1';
    if (editSingleDay) setActiveTab('day');
    openScheduleReminder(requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ? requestedDate : today, editSingleDay);
  }, [searchParams, today, openScheduleReminder]);
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (typeof detail?.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(detail.date)) return;
      if (detail.source === 'work-help') setActiveTab(detail.edit === true ? 'day' : 'schedule');
      openScheduleReminder(detail.date, detail.edit === true);
    };
    window.addEventListener('mobo:schedule-open', open);
    return () => window.removeEventListener('mobo:schedule-open', open);
  }, [openScheduleReminder, setActiveTab]);

  const isCompleted = workDay?.status === 'completed' || Boolean(workDay?.endedAt);
  const activeWorkDay = workDay && !isCompleted ? workDay : null;
  const previousWorkDay = unfinished ?? (activeWorkDay && activeWorkDay.date < today ? activeWorkDay : null);
  const hasPreviousWorkday = Boolean(previousWorkDay);
  const closingWorkDay = previousWorkDay ?? activeWorkDay;
  const lateArrivalDeviation = workDay?.deviations?.find((item) => item.kind === 'late_arrival') ?? null;
  const earlyFinishDeviation = workDay?.deviations?.find((item) => item.kind === 'early_finish') ?? null;
  const needsLateArrivalReason = Boolean(activeWorkDay && activeWorkDay.lateMinutes >= lateArrivalThresholdMinutes && !lateArrivalDeviation);
  const displayedWorkDayStatus = isCompleted ? 'completed' : workDay?.status;
  const availableShiftOptions = getShiftOptionsForDepartment(user.department);
  const availableStartShiftOptions = startShiftCodes
    ? availableShiftOptions.filter((shift) => startShiftCodes.includes(shift.code))
    : availableShiftOptions;
  const selectedShiftOption = availableShiftOptions.find((shift) => shift.code === selectedShift);
  const elapsedMs = getElapsed(workDay, displayNow);
  const elapsedLabel = formatDuration(elapsedMs);
  const activeElapsedLabel = formatDurationWithSeconds(elapsedMs);
  const conciseAttendanceSummary = Boolean(appSetupProposal?.finishProposal && needsWorkdayEndReminder(user));
  const shiftStart = workDay ? workDay.shiftStartMinutes : selectedShiftOption?.startMinutes;
  const shiftEnd = workDay ? workDay.shiftEndMinutes : selectedShiftOption?.endMinutes;
  const shiftControlEnabled = usesWorkdayShiftControl(user);
  // The shift menu exists only where the shift list is defined (retail, wholesale); procurement keeps its own day card unchanged.
  const canShiftMenu = !usesRetailCashHandover(user) && Boolean(supportedShiftCodesByDepartment[user.department]);
  const canUseCashOperations = shiftControlEnabled && !retailCashMode;
  const shiftCorrectionWindowOpen = Boolean(activeWorkDay && shiftCorrectionState.canCorrect);
  const cashOperationTotal = cashOperationsState.reduce((sum, operation) => sum + operation.amount, 0);

  const syncCurrentWorkdayState = useCallback(async (replaceInFlight = false, checkWorkDayId?:number) => {
    // iOS standalone web apps can leave a fetch pending while resuming. Do not
    // abort it on the next interval: that would keep the UI on its initial
    // server snapshot forever. A sync after a user action is different: it must
    // replace an older background request so the UI cannot keep stale fields.
    if (workdaySyncInFlightRef.current) {
      if (!replaceInFlight) return;
      workdaySyncAbortRef.current?.abort();
    }

    const controller = new AbortController();
    workdaySyncAbortRef.current = controller;
    workdaySyncInFlightRef.current = true;
    const timeout = window.setTimeout(() => controller.abort(), workdaySyncTimeoutMs);

    try {
      const targetCheckId=checkWorkDayId ?? kkmCompletionErrorRef.current;
      const response = await request('/api/employee/workday/today'+(targetCheckId?`?checkWorkDayId=${targetCheckId}`:''), {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) return;
      setIsOnline(true);
      const payload: unknown = await response.json();
      const snapshot = readEmployeeWorkdaySnapshot(payload);
      if (!snapshot || controller.signal.aborted) return;
      const snapshotToday = isRecord(payload) && typeof payload.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.today) ? payload.today : today;
      setToday(snapshotToday);

      if (snapshot.workDay?.endedAt || snapshot.workDay?.status === 'completed') {
        setActiveHandoverTaskId(null);
        setCloseBlockedSheetOpen(false);
        setHandoverSaveError('');
      }
      setWorkDay(snapshot.workDay);
      setUnfinished(snapshot.unfinishedWorkDay);
      setDepartmentWorkdaysState(snapshot.departmentWorkdays);
      setDepartmentVacationsState((current) => replaceVacationRange(current, snapshot.departmentVacations, snapshotToday, snapshotToday));
      setShiftControlState(snapshot.shiftControl);
      setCashOperationsState(snapshot.cashOperations);
      setRequiredIssuesState(snapshot.requiredIssues);
      setPaymentChecksState(snapshot.paymentChecks);
      setCloseExceptionRequestState(snapshot.closeExceptionRequest);
      setCashEncashmentExceptionRequestState(snapshot.cashEncashmentExceptionRequest);
      setShiftCorrectionState(snapshot.shiftCorrection);
      if (!snapshot.requiredIssues.length) setCloseBlocked(false);
      const checkedWorkDay=isRecord(payload)&&isRecord(payload.checkedWorkDay)?payload.checkedWorkDay:null;
      if(kkmCompletionErrorRef.current && checkedWorkDay?.id===kkmCompletionErrorRef.current && (checkedWorkDay.status==='completed'||checkedWorkDay.endedAt)){kkmCompletionErrorRef.current=null;setError('');setHandoverSaveError('');setMessage('Рабочий день завершён');}
      return {...snapshot,checkedWorkDay};
    } catch {
      if (workdaySyncAbortRef.current === controller) setIsOnline(false);
      // Keep the last valid snapshot and retry on the next scheduled sync.
    } finally {
      window.clearTimeout(timeout);
      if (workdaySyncAbortRef.current === controller) {
        workdaySyncAbortRef.current = null;
        workdaySyncInFlightRef.current = false;
      }
    }
  }, []);

  useEffect(() => {
    if (activeTab !== 'day') return;
    const stopVisibleSync = startVisibleSync(async () => { await syncCurrentWorkdayState(); }, workdaySyncIntervalMs);
    return () => {
      stopVisibleSync();
      workdaySyncAbortRef.current?.abort();
      workdaySyncAbortRef.current = null;
      workdaySyncInFlightRef.current = false;
    };
  }, [activeTab, syncCurrentWorkdayState]);

  const refreshCashOutboxCount = useCallback(async () => {
    if (preview) return;
    try {
      const items = await listEmployeeCashOutboxItems();
      const ownItems = items.filter((item) => item.userId === user.id);
      setCashOutboxCount(ownItems.length);
      setCashPhotoOutboxCount(ownItems.filter(item => item.protocol === 2 && item.metadataSaved).length);
      setCashVolatilePhotoCount(ownItems.filter(item => isEmployeeCashPhotoVolatile(item.id)).length);
      // If IndexedDB refused the photo, retain the open review in memory.
      // resolveCashDuplicate clears it explicitly after the employee's choice.
      setCashDuplicateItem(current => ownItems.find(item => item.duplicateOf) ?? current);
    } catch {
      // A failed storage read cannot prove that a pending photo disappeared.
    }
  }, [user.id]);

  const uploadCashItem = useCallback(async (item: EmployeeCashOutboxItem, onProgress?: (progress: number) => void, onUploaded?: () => void, checkReceipt = false, retained = true, onPersisted?: (operation: CashOperation) => void, intentOnly = false) => {
    const finishAudit = beginEmployeeOperation('cash_send', { ref: item.id });
    let durableReceipt: { operation: CashOperation } | null = null;
    let stopPersistenceWatch = () => {};
    const uploaded = () => {
      onUploaded?.();
      if (onPersisted) stopPersistenceWatch = watchEmployeeCashPersistence<CashOperation>(item, operation => {
        durableReceipt = { operation };
        setCashOperationsState(current => [operation, ...current.filter(row => row.id !== operation.id)]);
        onPersisted(operation);
      });
    };
    try {
      if (item.protocol === 2 && item.metadataFirst !== false) {
        const callbacks = {
          onMetadata: async (operation: CashOperation) => {
            try { await saveEmployeeCashOutboxItem({ ...item, metadataSaved: true }); }
            catch { /* The original committed outbox file remains; do not stop its upload after a metadata receipt. */ }
            setCashOperationsState(current => mergeCashOperation(current, operation));
            await refreshCashOutboxCount();
            onPersisted?.(operation);
          },
          onOperation: (operation: CashOperation) => setCashOperationsState(current => mergeCashOperation(current, operation)),
          onPhotoProgress: onProgress,
        };
        const result = intentOnly ? await saveEmployeeCashIntent<CashOperation>(item, callbacks) : await transferEmployeeCash<CashOperation>(item, callbacks);
        if (!cashMetadataAcknowledges(result, item) || !intentOnly && !cashOutboxResponseAcknowledges(result, item)) throw new Error('Портал пока не подтвердил сохранение.');
        if (cashOutboxResponseAcknowledges(result, item)) onUploaded?.();
        finishAudit('completed');
        cashRetryAfterRef.current = 0;
        cashRetryDelayRef.current = 0;
        setCashOperationsState(current => mergeCashOperation(current, result.operation));
        return result;
      }
      const receipt = checkReceipt ? await readEmployeeCashReceipt<CashOperation>(item) : null;
      const result: { operation: CashOperation; message?: string } = receipt ?? await uploadFormData<{ operation: CashOperation; message?: string }>(item.url, 'POST', cashOutboxFormData(item), 'Не удалось отправить инкассацию', onProgress, uploaded);
      if (!cashOutboxResponseAcknowledges(result, item)) throw new Error('Портал не подтвердил сохранение операции.');
      finishAudit('completed');
      cashRetryAfterRef.current = 0;
      cashRetryDelayRef.current = 0;
      setCashOperationsState(current => [result.operation, ...current.filter(row => row.id !== result.operation.id)]);
      return result;
    } catch (reason) {
      // A lost final response cannot revoke an already verified portal receipt.
      if (durableReceipt) { finishAudit('completed'); return durableReceipt; }
      finishAudit(retained ? 'queued' : 'failed', navigator.onLine ? 'request' : 'network');
      const duplicate = reason instanceof EmployeeApiError || reason instanceof CashTransferError ? cashDuplicateResult(reason.payload, item) : null;
      if (duplicate) {
        const blocked = { ...item, duplicateOf: duplicate };
        setCashDuplicateItem(blocked);
        try { await saveEmployeeCashOutboxItem(blocked); } catch { /* Keep the open review and the server's durable duplicate guard. */ }
      }
      cashRetryDelayRef.current = Math.min(300_000, Math.max(30_000, cashRetryDelayRef.current * 2));
      cashRetryAfterRef.current = Date.now() + cashRetryDelayRef.current;
      throw reason;
    } finally { stopPersistenceWatch(); }
  }, [refreshCashOutboxCount]);

  const flushCashOutbox = useCallback(async (force = false) => {
    if (preview) return;
    if (cashOutboxSyncingRef.current || cashTransferInFlightRef.current || document.visibilityState !== 'visible') return;
    cashOutboxSyncingRef.current = true;
    let holdsFinancialLock = false;
    setCashOutboxSyncing(true);
    let saved = 0;
    let failure = '';
    try {
      const items = (await listEmployeeCashOutboxItems())
        .filter((item) => item.userId === user.id)
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
      // A temporary storage refusal can recover without internet. Do not make
      // safe local retention wait for the network retry/backoff window.
      const volatile = items.filter(item => isEmployeeCashPhotoVolatile(item.id));
      for (const item of volatile) {
        try { await saveEmployeeCashOutboxItem(item); } catch { /* First file is still retained. */ }
      }
      if (volatile.length) await refreshCashOutboxCount();
      if (!navigator.onLine || !force && Date.now() < cashRetryAfterRef.current) return;
      setCashOutboxError('');
      for (const item of items) {
        if (await stopReviewedCashPhotoRetry(item).catch(() => false)) continue;
        if (item.duplicateOf) { setCashDuplicateItem(item); failure = 'Проверьте, не отправлена ли инкассация повторно.'; break; }
        try {
          if (!item.metadataSaved) {
            if (!holdsFinancialLock && cashTransferInFlightRef.current) break;
            cashTransferInFlightRef.current = true;
            holdsFinancialLock = true;
          } else if (holdsFinancialLock) {
            holdsFinancialLock = false;
            cashTransferInFlightRef.current = false;
          }
          await uploadCashItem(item, undefined, undefined, true, true, () => {
            // Only the money receipt owns this guard. A photo transfer can
            // continue while a DIFFERENT physical transfer is being submitted.
            if (holdsFinancialLock) {
              holdsFinancialLock = false;
              cashTransferInFlightRef.current = false;
            }
          });
          await removeEmployeeCashOutboxItem(item.id);
          saved += 1;
        } catch (reason) {
          failure = reason instanceof Error ? reason.message : 'Не удалось отправить сохранённую инкассацию.';
          if (!holdsFinancialLock) continue; // One delayed photo cannot hold other accepted evidence.
          break;
        }
      }
      await refreshCashOutboxCount();
      if (failure) setCashOutboxError(failure);
      if (saved > 0) {
        void syncCurrentWorkdayState(true).catch(() => {});
      }
    } catch {
      // IndexedDB can be unavailable in a private browser session. Online work
      // still follows the ordinary server path in that case.
    } finally {
      cashOutboxSyncingRef.current = false;
      if (holdsFinancialLock) cashTransferInFlightRef.current = false;
      setCashOutboxSyncing(false);
      if (saved > 0 && !failure) queueMicrotask(() => { void flushCashOutbox(); });
    }
  }, [refreshCashOutboxCount, syncCurrentWorkdayState, uploadCashItem, user.id]);

  useEffect(() => {
    const updateConnection = () => {
      const online = navigator.onLine;
      if (!online) setIsOnline(false);
      if (online && document.visibilityState === 'visible') {
        void syncCurrentWorkdayState(true);
        void flushCashOutbox(true);
      }
    };
    updateConnection();
    const cashRetryTimer = window.setInterval(() => { void flushCashOutbox(); }, 30_000);
    void refreshCashOutboxCount();
    window.addEventListener('online', updateConnection);
    window.addEventListener('offline', updateConnection);
    document.addEventListener('visibilitychange', updateConnection);
    return () => {
      window.clearInterval(cashRetryTimer);
      window.removeEventListener('online', updateConnection);
      window.removeEventListener('offline', updateConnection);
      document.removeEventListener('visibilitychange', updateConnection);
    };
  }, [flushCashOutbox, refreshCashOutboxCount, syncCurrentWorkdayState]);

  const syncScheduleState = useCallback(async () => {
    const requestedMonth = scheduleMode === 'month' ? calendarMonth : null;
    const auditPeriod = requestedMonth || today.slice(0,7);
    const auditKey = `${scheduleMode}:${auditPeriod}`;
    const finishAudit = beginEmployeeOperation('schedule_load', {disabled:!!preview || activeTab !== 'schedule' || scheduleAuditSeen.current === auditKey,period:auditPeriod});
    if (activeTab === 'schedule') scheduleAuditSeen.current = auditKey;
    if (requestedMonth) setLoadingScheduleMonth(requestedMonth);
    try {
      const query = requestedMonth ? `?month=${encodeURIComponent(requestedMonth)}` : '';
      const response = await request(`/api/employee/workday/schedule${query}`, { cache: 'no-store' });
      if (!response.ok) { finishAudit('failed','request'); return; }
      const payload: unknown = await response.json();
      if (!isRecord(payload) || !Array.isArray(payload.ownSchedule) || !Array.isArray(payload.departmentSchedule)) { finishAudit('failed','incomplete'); return; }
      const range = payload.range;
      if (!isRecord(range) || typeof range.from !== 'string' || typeof range.to !== 'string') { finishAudit('failed','incomplete'); return; }
      if (typeof payload.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.today)) setToday(payload.today);
      setOwnScheduleState((current) => replaceScheduleRange(current, payload.ownSchedule as ScheduleEntry[], range.from as string, range.to as string));
      if (Array.isArray(payload.dayOutcomes)) {
        const { from, to } = range;
        const incoming = payload.dayOutcomes as typeof dayOutcomes;
        setDayOutcomes(current => [...current.filter(day => day.date < from || day.date > to), ...incoming]);
      }
      setDepartmentScheduleState((current) => replaceScheduleRange(current, payload.departmentSchedule as ScheduleEntry[], range.from as string, range.to as string));
      if (Array.isArray(payload.ownVacations)) setOwnVacationsState((current) => replaceVacationRange(current, payload.ownVacations as EmployeeVacation[], range.from as string, range.to as string));
      if (Array.isArray(payload.departmentVacations)) setDepartmentVacationsState((current) => replaceVacationRange(current, payload.departmentVacations as EmployeeVacation[], range.from as string, range.to as string));
      if (Array.isArray(payload.replacementRequestDates)) {
        setReplacementRequestDates(new Set(payload.replacementRequestDates.filter((date): date is string => typeof date === 'string')));
      }
      if (requestedMonth) {
        setLoadedScheduleMonths((current) => new Set(current).add(requestedMonth));
      }
      window.dispatchEvent(new Event('mobo:attention-refresh'));
      finishAudit('completed');
    } catch {
      finishAudit('failed',navigator.onLine ? 'request' : 'network');
      // Keep the last valid schedule and retry on the next visible sync.
    } finally {
      if (requestedMonth) setLoadingScheduleMonth((current) => (current === requestedMonth ? null : current));
    }
  }, [calendarMonth, scheduleMode, activeTab, preview, today]);

  useEffect(() => {
    if (activeTab !== 'schedule') return;
    return startVisibleSync(syncScheduleState, scheduleSyncIntervalMs);
  }, [activeTab, syncScheduleState]);

  const todayDepartmentEntries = departmentScheduleByDate.get(today) ?? [];
  const todayEntryByUser = new Map(todayDepartmentEntries.map((entry) => [entry.userId, entry]));
  const todayWorkdayByUser = new Map(departmentWorkdaysState.filter((entry) => entry.date === today).map((entry) => [entry.userId, entry]));
  const colleagueUsers = departmentUsers.filter((person) => person.id !== user.id).sort(byName);
  const todayPresence = (person: UserSummary) => colleaguePresence(
    departmentVacationForDate(today, person.id) ? 'off' : todayEntryByUser.get(person.id)?.status,
    todayWorkdayByUser.get(person.id),
  );
  const workingColleagues = colleagueUsers.filter((person) => todayPresence(person) === 'active');
  const completedColleagues = colleagueUsers.filter((person) => todayPresence(person) === 'completed');
  const scheduledColleagues = colleagueUsers.filter((person) => todayPresence(person) === 'scheduled');
  const vacationColleagues = colleagueUsers.filter((person) => Boolean(departmentVacationForDate(today, person.id)));
  const offColleagues = colleagueUsers.filter((person) => todayPresence(person) === 'off' && !departmentVacationForDate(today, person.id));
  const missingColleagues = colleagueUsers.filter((person) => todayPresence(person) === 'missing');
  const scheduledWorkingUserIds = todayDepartmentEntries
    .filter((entry) => entry.status === 'working' && !departmentVacationForDate(today, entry.userId))
    .map((entry) => entry.userId);
  const shiftControlBelongsToToday = shiftControlState.run?.date === today;
  const shiftControlCompleted = shiftControlState.run?.status === 'completed' || shiftControlState.run?.completedAt;
  const showShiftControl =
    !hasPreviousWorkday &&
    shiftControlEnabled &&
    Boolean(shiftControlState.run) &&
    shiftControlBelongsToToday &&
    !(isCompleted && shiftControlCompleted);
  const shiftControlTasks = shiftControlState.tasks;
  const hiddenDuringHandoverCategories = new Set(['handover', 'closing']);
  const visibleShiftControlTasks = activeHandoverTaskId
    ? shiftControlTasks.filter((task) => task.status === 'done' || !hiddenDuringHandoverCategories.has(task.category))
    : shiftControlTasks;
  const pendingShiftControlTasks = visibleShiftControlTasks.filter((task) => task.status !== 'done');
  const actionableShiftControlTask = earlyFinishDeviation
    ? pendingShiftControlTasks[0] ?? null
    : pendingShiftControlTasks.find((task) => task.plannedTimeMinutes === null || task.plannedTimeMinutes === undefined || getMoscowMinutes(displayNow) >= task.plannedTimeMinutes) ?? null;
  const handoverTask = shiftControlTasks.find((task) => task.category === 'handover') ?? null;
  const isHandoverDone = handoverTask?.status === 'done';
  const handoverHasSavedProgress = Boolean(
    handoverTask
    && handoverTask.status !== 'done'
    && isRecord(handoverTask.handoverData)
    && handoverTask.handoverData.draft === true,
  );
  const activeHandoverTask = activeHandoverTaskId ? shiftControlTasks.find((task) => task.id === activeHandoverTaskId) ?? null : null;
  const nextShiftControlTask =
    actionableShiftControlTask
      ? pendingShiftControlTasks.find((task) => task.id !== actionableShiftControlTask.id) ?? null
      : pendingShiftControlTasks[0] ?? null;
  const primaryShiftControlTask = actionableShiftControlTask ?? nextShiftControlTask;
  const inspectedShiftControlTask = actionableShiftControlTask ?? (preview ? primaryShiftControlTask : null);
  const remainingShiftControlCount = pendingShiftControlTasks.length;
  const otherShiftControlTaskCount = pendingShiftControlTasks.filter((task) => task.id !== primaryShiftControlTask?.id).length;
  const completedKkmCloseCheck = readRecord(handoverTask?.handoverData, 'kkmCloseCheck');
  const kkmClosureConfirmed = completedKkmCloseCheck?.status === 'confirmed';
  const kkmNotOpened = completedKkmCloseCheck?.status === 'not_opened';
  const kkmOneCNotOpened = completedKkmCloseCheck?.status === 'one_c_not_opened';
  const closedWithoutEncashment = completedWithoutEncashment(handoverTask);
  const kkmCloseIssue = requiredIssuesState.find((issue) => (
    issue.ruleKey === 'kkm_shift_not_closed' && issue.originDate === closingWorkDay?.date
  )) ?? null;
  const savedKkmConfirmation = kkmCloseConfirmation(handoverTask?.handoverData);
  const kkmFinishPending = !isCompleted && Boolean(savedKkmConfirmation) && handoverTask?.status!=='done' && !requiredIssuesState.some(issue=>issue.ruleKey!=='kkm_shift_not_closed');
  const hasClosingReceipt = hasHandoverPhoto(readSavedPhoto(handoverTask?.handoverData,'zReport')) || Boolean(handoverTask && kkmPhotoRetry.current?.taskId===handoverTask.id);
  const kkmConfirmationRequired = !isCompleted && Boolean(completedKkmCloseCheck?.status) && !kkmClosureConfirmed && !kkmNotOpened && !kkmOneCNotOpened && !kkmCloseConfirmation(handoverTask?.handoverData);
  const showKkmConfirmation = Boolean(kkmCloseIssue) || kkmConfirmationRequired || kkmFinishPending;
  const handoverWasBlocked = isRecord(handoverTask?.handoverData) && typeof handoverTask.handoverData.closeBlockedAt === 'string';
  const priorCash=readRecord(handoverTask?.handoverData,'personalCash');
  const canResolvePreviousKkm = Boolean(previousWorkDay && showKkmConfirmation && shiftControlState.run?.workDayEntryId===previousWorkDay.id && typeof priorCash?.cashBalance==='number' && Number.isFinite(priorCash.cashBalance));
  const showCloseResolution = (!hasPreviousWorkday || canResolvePreviousKkm) && !isCompleted && (kkmConfirmationRequired || kkmFinishPending || requiredIssuesState.length > 0 && (closeBlocked || handoverWasBlocked || Boolean(kkmCloseIssue) || Boolean(closeExceptionRequestState)));
  const requiredIssuesForBanner = showCloseResolution
    ? requiredIssuesState.filter((issue) => issue.ruleKey !== 'kkm_shift_not_closed')
    : requiredIssuesState;
  const blockingItems: EmployeeBlockingItem[] = requiredIssuesForBanner.map((issue) => {
    const issueView = workdayIssueView(issue);
    return { id: issue.id, href: `/employee/issues/${issue.id}`, title: issueView.bannerTitle, meta: issueView.summaryMeta || issue.detail };
  });
  const attentionCount = requiredIssuesForBanner.length + paymentChecksState.length;
  const attentionIsReceiptsOnly = requiredIssuesForBanner.every((issue) => issue.ruleKey === 'credit_realization_mismatch');
  const attentionItems: EmployeeBlockingItem[] = [
    ...blockingItems.map((item) => ({ ...item, blocking: showCloseResolution })),
    ...paymentChecksState.map((check) => {
      const view = terminalFiscalEmployeeReviewSummary(check);
      return { id: check.id, href: `/employee/payment-checks/${check.id}`, title: view.title, meta: view.meta, blocking: false };
    }),
  ];
  const persistedHandoverDraft = handoverHasSavedProgress && handoverTask && isRecord(handoverTask.handoverData)
    ? draftFromHandoverData(handoverTask.handoverData)
    : handoverDraft;
  const savedBalanceValue = parseMoneyInput(handoverDraft.personalCashBalance || persistedHandoverDraft.personalCashBalance);
  const savedBalanceLabel = savedBalanceValue === null ? '' : `Остаток ${formatShiftMoney(savedBalanceValue)} ₽`;
  const checksSuffix = paymentChecksState.length > 0 ? ` · ещё ${paymentChecksState.length} ${countWord(paymentChecksState.length, 'проверка', 'проверки', 'проверок')}` : '';

  useEffect(() => {
    if (openShiftTaskId === null && (!activeHandoverTaskId || showCloseResolution) && !cashOperationDraft.direction && !closeResolutionOpen && !closeBlockedSheetOpen && !staleCloseOpen && !deviationSheetKind) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previousOverflow; };
  }, [openShiftTaskId, activeHandoverTaskId, showCloseResolution, cashOperationDraft.direction, closeResolutionOpen, closeBlockedSheetOpen, staleCloseOpen, deviationSheetKind]);

  useEffect(() => {
    if (!needsLateArrivalReason || !activeWorkDay || latePromptWorkdayIdRef.current === activeWorkDay.id) return;
    latePromptWorkdayIdRef.current = activeWorkDay.id;
    setDeviationReason('');
    setDeviationComment('');
    setDeviationSheetKind('late_arrival');
  }, [activeWorkDay, needsLateArrivalReason]);

  function openEarlyFinishSheet() {
    workflowEvent('deviation','opened');
    const moscowParts = new Intl.DateTimeFormat('ru-RU', {
      timeZone: 'Europe/Moscow',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const hour = moscowParts.find((part) => part.type === 'hour')?.value ?? '16';
    const minute = moscowParts.find((part) => part.type === 'minute')?.value ?? '30';
    const currentMinutes = Number(hour) * 60 + Number(minute);
    const minimum = (activeWorkDay?.shiftStartMinutes ?? currentMinutes - 1) + 1;
    const maximum = (activeWorkDay?.shiftEndMinutes ?? currentMinutes + 1) - 1;
    const suggestedMinutes = Math.max(minimum, Math.min(currentMinutes, maximum));
    setEarlyFinishTime(`${String(Math.floor(suggestedMinutes / 60)).padStart(2, '0')}:${String(suggestedMinutes % 60).padStart(2, '0')}`);
    setDeviationReason('');
    setDeviationComment('');
    setDeviationSheetKind('early_finish');
  }

  async function submitWorkdayDeviation() {
    workflowEvent('deviation','submit_clicked');
    if (preview) { preview.blocked(); return; }
    if (!deviationSheetKind || isSaving) return;
    setIsSaving(true);
    setError('');
    try {
      const response = await request('/api/employee/workday/deviations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: deviationSheetKind,
          reasonCode: deviationReason,
          comment: deviationComment,
          requestedEndTime: deviationSheetKind === 'early_finish' ? earlyFinishTime : undefined,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : 'Не удалось сохранить.');
      setDeviationSheetKind(null);
      setDeviationReason('');
      setDeviationComment('');
      await syncCurrentWorkdayState(true);
      setMessage(deviationSheetKind === 'late_arrival' ? 'Причина опоздания сохранена.' : 'Сдача смены начата.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось сохранить.');
    } finally {
      setIsSaving(false);
    }
  }
  const currentRequiredIssueIds = requiredIssuesState.map((issue) => issue.id).sort((a, b) => a - b);
  const closeExceptionMatchesCurrentIssues = Boolean(
    closeExceptionRequestState
    && sameIssueIds(normalizedIssueIds(closeExceptionRequestState.issueIds), currentRequiredIssueIds),
  );
  const currentCloseExceptionStatus = closeExceptionMatchesCurrentIssues ? closeExceptionRequestState?.status : null;
  function buildHandoverSteps(draft = handoverDraft) {
    const draftCashBalance = parseMoneyInput(draft.personalCashBalance);
    return buildShiftHandoverSteps({
      personalCashBalance: draftCashBalance,
      cashCommentRequired: draft.cashCommentRequired,
      isRetail: user.department === 'retail',
      isStoreClosingShift: isStoreClosingShift(closingWorkDay?.shiftCode ?? workDay?.shiftCode),
      requiresKkmClose: user.department === 'retail',
    });
  }
  const handoverSteps = buildHandoverSteps(handoverDraft);
  const canEditOwnScheduleDate = (date: string) => date >= today || canEditDianaPastSchedule(user, date, today);
  const calendarDays = useMemo(() => buildCalendarMonth(calendarMonth), [calendarMonth]);
  const scheduleMonthLoaded = loadedScheduleMonths.has(calendarMonth);
  const scheduleMonthLoading = loadingScheduleMonth === calendarMonth;
  const incompleteScheduleDates = calendarDays.filter((cell) => (
    cell.inMonth && canEditOwnScheduleDate(cell.date) && !ownScheduleByDate.has(cell.date) && !ownVacationForDate(cell.date)
  ));
  const upcomingOwnVacation = ownVacationsState
    .filter((vacation) => vacation.status === 'active' && vacation.dateTo >= today)
    .sort((left, right) => left.dateFrom.localeCompare(right.dateFrom))[0] ?? null;
  const bulkEditableDates = Object.keys(bulkOriginalStatuses).sort();
  const bulkScheduleChanges = buildSchedulePlanChanges(bulkOriginalStatuses, bulkScheduleDraft);
  const bulkCounts = bulkScheduleCounts(bulkScheduleChanges);
  const bulkHasMixedChanges = bulkCounts.workingDays > 0 && bulkCounts.offDays > 0;
  const bulkSelectionChanged = bulkCounts.totalDays > 0;
  const activeDepartmentUserIds = new Set(departmentUsers.map((person) => person.id));
  const bulkCoverage = bulkScheduleChanges
    .filter((change) => change.previousStatus === 'working' && change.status === 'off')
    .map((change) => {
    const workingBefore = (departmentScheduleByDate.get(change.date) ?? [])
      .filter((entry) => activeDepartmentUserIds.has(entry.userId) && entry.status === 'working' && !departmentVacationForDate(change.date, entry.userId)).length;
    const workingAfter = scheduleWorkingCountAfterChange({
      workingBefore,
      previousStatus: change.previousStatus ?? null,
      nextStatus: change.status,
    });
    return { date: change.date, coverage: scheduleCoverage(user.department, workingAfter) };
  });
  const bulkReducedCount = bulkCoverage.filter(({ coverage }) => coverage.state === 'reduced').length;
  const bulkEmptyCount = bulkCoverage.filter(({ coverage }) => coverage.state === 'empty').length;

  // «Ваши дни на неделю» (approved 2026-11-08).
  const weekDays = useMemo(() => weekSheetDays({ today, entries: ownScheduleState, vacations: ownVacationsState, includeToday: !workDay }), [today, ownScheduleState, ownVacationsState, workDay]);
  const weekThrough = weekSheetThroughLabel(weekDays);
  const weekLastWeek = useMemo(() => weekSheetLastWeek(weekDays, ownScheduleState), [weekDays, ownScheduleState]);
  // Automatic openings only care about today and tomorrow; later days never trigger the sheet.
  const weekHasMissing = weekDays.some((day) => (day.highlight || day.date === today) && !day.vacation && !day.status);
  const weekCoverageWarning = useCallback((draft: Record<string, WeekSheetStatus | null>) => {
    const states = weekSheetChanges(weekDays, draft)
      .filter((change) => change.previousStatus === 'working' && change.status === 'off')
      .map((change) => {
        const workingBefore = (departmentScheduleByDate.get(change.date) ?? [])
          .filter((entry) => activeDepartmentUserIds.has(entry.userId) && entry.status === 'working' && !departmentVacationForDate(change.date, entry.userId)).length;
        return scheduleCoverage(user.department, scheduleWorkingCountAfterChange({ workingBefore, previousStatus: change.previousStatus, nextStatus: change.status })).state;
      });
    const reduced = states.filter((state) => state === 'reduced').length, empty = states.filter((state) => state === 'empty').length;
    return [reduced > 0 ? `Сокращённый состав — ${reduced} дн.` : '', empty > 0 ? `Никто не выходит — ${empty} дн.` : ''].filter(Boolean).join(' · ');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekDays, departmentScheduleByDate, departmentVacationForDate, user.department]);
  useEffect(() => {
    if (!pendingMonthBulk || activeTab !== 'schedule' || !scheduleMonthLoaded || bulkScheduleMode) return;
    setPendingMonthBulk(false);
    startBulkSchedule();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingMonthBulk, activeTab, scheduleMonthLoaded, bulkScheduleMode]);
  // Automatic openings: after the QR start, after leaving / handing over the shift,
  // or on a marked day off. At most twice a day; never on top of another dialog.
  const weekAutoRef = useRef<{ timer: ReturnType<typeof setInterval> | null }>({ timer: null });
  const openWeekSheetAuto = useCallback(() => {
    if (preview || !weekHasMissing) return;
    const key = `mobo-week-sheet-auto:${today}`;
    let shown = 0;
    try { shown = Number(localStorage.getItem(key) || '0') || 0; } catch { /* per-device convenience only */ }
    if (!weekSheetAutoAllowed(shown)) return;
    if (weekAutoRef.current.timer) clearInterval(weekAutoRef.current.timer);
    let tries = 0;
    const attempt = () => {
      tries += 1;
      const busy = document.querySelector('dialog[open], [role=dialog][aria-modal=true]') || document.visibilityState !== 'visible';
      if (busy && tries < 60) return;
      if (weekAutoRef.current.timer) clearInterval(weekAutoRef.current.timer);
      weekAutoRef.current.timer = null;
      if (busy) return;
      try { localStorage.setItem(key, String(shown + 1)); } catch { /* ignore */ }
      setWeekSheetError('');
      setWeekSheetOpen(true);
    };
    weekAutoRef.current.timer = setInterval(attempt, 500);
    attempt();
  }, [preview, weekHasMissing, today]);
  useEffect(() => () => { if (weekAutoRef.current.timer) clearInterval(weekAutoRef.current.timer); }, []);
  const afterStartHandled = useRef(false);
  useEffect(() => {
    if (afterStartHandled.current || preview) return;
    if (appSetupProposal?.state === 'checking') return; // wait until the notification status is known
    let marker: { date?: string; marked?: boolean } | null = null;
    try { marker = JSON.parse(sessionStorage.getItem('mobo-after-start') || 'null'); sessionStorage.removeItem('mobo-after-start'); } catch { marker = null; }
    if (!marker || marker.date !== today || !workDay) {
      afterStartHandled.current = true;
      // A marked day off without a QR start: ask once when the app opens.
      if (!workDay && !unfinished && ownScheduleByDate.get(today)?.status === 'off') openWeekSheetAuto();
      return;
    }
    afterStartHandled.current = true;
    if (marker.marked) setMessage('День начат · сегодня отмечен в графике');
    let askedDays: string[] = [];
    try { askedDays = JSON.parse(localStorage.getItem('mobo-push-ask-days') || '[]'); if (!Array.isArray(askedDays)) askedDays = []; } catch { askedDays = []; }
    if (appSetupProposal?.state === 'notifications' && pushAskAllowed(askedDays, today)) {
      try { localStorage.setItem('mobo-push-ask-days', JSON.stringify([...askedDays, today].slice(-10))); } catch { /* ignore */ }
      setPushAskOpen(true);
      return;
    }
    openWeekSheetAuto();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today, workDay, appSetupProposal?.state]);
  const closePushAsk = () => { setPushAskOpen(false); openWeekSheetAuto(); };
  const wasCompleted = useRef(isCompleted);
  useEffect(() => {
    if (!wasCompleted.current && isCompleted) openWeekSheetAuto();
    wasCompleted.current = isCompleted;
  }, [isCompleted, openWeekSheetAuto]);

  function getColleagueRows(date: string) {
    const entries = departmentScheduleByDate.get(date) ?? [];
    const entryByUser = new Map(entries.map((entry) => [entry.userId, entry]));
    const statusRank = (status?: string) => status === 'working' ? 0 : status === 'off' ? 1 : 2;
    return colleagueUsers
      .map((person) => ({
        person,
        entry: departmentVacationForDate(date, person.id) ? undefined : entryByUser.get(person.id),
      }))
      .sort((left, right) => statusRank(left.entry?.status) - statusRank(right.entry?.status) || left.person.name.localeCompare(right.person.name, 'ru'));
  }

  function personDisplayName(name: string) {
    return schedulePersonLabel(name, departmentUsers.map((person) => person.name));
  }

  function colleagueDetail(person: UserSummary) {
    const workday = todayWorkdayByUser.get(person.id);
    if (workday && needsWorkdayEndReminder(person)) return actualColleagueWorkday(workday);
    if (workday?.shiftCode) return `Смена ${shiftLabel(workday.shiftCode)}`;
    if (todayPresence(person) === 'scheduled') {
      const shiftContext = {
        department: user.department,
        colleagueUserId: person.id,
        scheduledWorkingUserIds,
        missingScheduleUserIds: departmentUsers.filter((employee) => !departmentVacationForDate(today, employee.id) && !(departmentScheduleByDate.get(today) ?? []).some((entry) => entry.userId === employee.id && (entry.status === 'working' || entry.status === 'off'))).map((employee) => employee.id),
        startedWorkdays: departmentWorkdaysState.filter((entry) => entry.date === today),
      };
      const expectedCode = expectedColleagueShiftCode(shiftContext);
      const expectedShift = expectedCode ? shiftOptions.find((shift) => shift.code === expectedCode) : null;
      if (hasColleagueShiftConflict(shiftContext)) return 'Проверьте график';
      return expectedShift ? `Смена по плану: ${shiftLabel(expectedCode!)}` : 'По графику работает сегодня';
    }
    return null;
  }

  function scheduleNames(rows: Array<{ person: UserSummary }>) {
    const names = rows.map(({ person }) => personDisplayName(person.name));
    if (names.length <= 1) return names[0] ?? '';
    if (names.length === 2) return `${names[0]} и ${names[1]}`;
    return `${names.slice(0, -1).join(', ')} и ${names.at(-1)}`;
  }

  function ownCalendarStatus(date: string, planned?: string) {
    if (workDay?.date === date) return 'working';
    return dayOutcomes.find(day => day.date === date)?.status
      ?? (ownVacationForDate(date) ? 'vacation' : planned);
  }

  function getWorkingInitials(date: string) {
    const entries = departmentScheduleByDate.get(date) ?? [];
    const entryByUser = new Map(entries.map((entry) => [entry.userId, entry]));
    const working = [...departmentUsers].sort(byName).filter((person) => (person.id === user.id && !bulkScheduleMode ? ownCalendarStatus(date, entryByUser.get(person.id)?.status) === 'working' : entryByUser.get(person.id)?.status === 'working' && !departmentVacationForDate(date, person.id)));
    const filledCount = departmentUsers.filter((person) => entryByUser.has(person.id) || departmentVacationForDate(date, person.id)).length;
    return {
      initials: working.slice(0, 3).map((person) => initials(person.name)),
      extraCount: Math.max(0, working.length - 3),
      count: working.length,
      complete: departmentUsers.length > 0 && filledCount === departmentUsers.length,
    };
  }

  function getVacationInitials(date: string) {
    const vacation = [...colleagueUsers]
      .sort(byName)
      .filter((person) => Boolean(departmentVacationForDate(date, person.id)));
    return {
      initials: vacation.slice(0, 2).map((person) => initials(person.name)),
      extraCount: Math.max(0, vacation.length - 2),
      count: vacation.length,
    };
  }

  function applySchedulePayload(payload: unknown) {
    if (!isRecord(payload) || !Array.isArray(payload.ownSchedule) || !Array.isArray(payload.departmentSchedule) || !isRecord(payload.range)) return false;
    const { from, to, monthKey } = payload.range;
    if (typeof from !== 'string' || typeof to !== 'string') return false;
    setOwnScheduleState((current) => replaceScheduleRange(current, payload.ownSchedule as ScheduleEntry[], from, to));
    setDepartmentScheduleState((current) => replaceScheduleRange(current, payload.departmentSchedule as ScheduleEntry[], from, to));
    if (Array.isArray(payload.ownVacations)) setOwnVacationsState((current) => replaceVacationRange(current, payload.ownVacations as EmployeeVacation[], from, to));
    if (Array.isArray(payload.departmentVacations)) setDepartmentVacationsState((current) => replaceVacationRange(current, payload.departmentVacations as EmployeeVacation[], from, to));
    if (Array.isArray(payload.replacementRequestDates)) {
      setReplacementRequestDates(new Set(payload.replacementRequestDates.filter((date): date is string => typeof date === 'string')));
    }
    if (typeof monthKey === 'string') setLoadedScheduleMonths((current) => new Set(current).add(monthKey));
    window.dispatchEvent(new Event('mobo:attention-refresh'));
    return true;
  }

  function ScheduleDayCard({ date, selected = false, compact = false, listView = false }: { date: string; selected?: boolean; compact?: boolean; listView?: boolean }) {
    const ownEntry = ownScheduleByDate.get(date);
    const ownVacation = ownVacationForDate(date);
    const colleagueRows = getColleagueRows(date);
    const selectedWorkingRows = colleagueRows.filter(({ entry }) => entry?.status === 'working');
    const activeDepartmentUserIds = new Set(departmentUsers.map((person) => person.id));
    const workingCount = (departmentScheduleByDate.get(date) ?? []).filter((entry) => activeDepartmentUserIds.has(entry.userId) && entry.status === 'working' && !departmentVacationForDate(date, entry.userId)).length;
    const coverage = scheduleCoverage(user.department, workingCount);
    const replacementRequested = date >= today && !ownVacation && coverage.needsReplacement && replacementRequestDates.has(date) && ownEntry?.status !== 'working';
    const canEdit = canEditOwnScheduleDate(date);
    const workingNames = scheduleNames(selectedWorkingRows);
    const unfilledNames = scheduleNames(colleagueRows.filter(({ person, entry }) => !entry && !departmentVacationForDate(date, person.id)));
    const colleaguesUnfilled = Boolean(unfilledNames);
    const vacationNames = scheduleNames(colleagueRows.filter(({ person }) => Boolean(departmentVacationForDate(date, person.id))));
    const displayStatus = ownCalendarStatus(date, ownEntry?.status);
    const statusCopy = displayStatus === 'vacation'
      ? 'В отпуске'
      : displayStatus === 'working'
      ? 'Вы работаете'
      : displayStatus === 'off'
        ? 'У вас выходной'
        : 'День не выбран';
    const peopleCopy = displayStatus === 'vacation' && ownVacation
      ? `${compact ? '' : 'Отпуск: '}${formatSchedulePeriod(ownVacation.dateFrom, ownVacation.dateTo)}`
      : displayStatus === 'working'
      ? workingNames ? `С вами: ${workingNames}` : colleaguesUnfilled ? '' : 'Работаете без коллег'
      : workingNames ? `Работают: ${workingNames}` : colleaguesUnfilled ? '' : 'Коллеги не работают';

    return (
      <div className={cn(
        'employee-material-day-card rounded-lg border bg-white',
        compact && 'pwa-schedule-day-summary',
        compact ? `grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 ${listView ? 'gap-y-1' : 'gap-y-1.5'} p-2.5` : 'p-3',
        selected ? 'border-slate-400 ring-2 ring-slate-200' : 'border-slate-200',
      )}>
        <div className={cn('flex items-center justify-between gap-3', compact && 'col-span-2')}>
          <div className='min-w-0'>
            <p className='truncate text-base font-extrabold text-slate-950'>{date === today ? 'Сегодня' : formatDateLabel(date)}</p>
          </div>
          {!compact && <Badge className={cn('shrink-0 whitespace-nowrap px-2 py-0.5 text-xs', displayStatus === 'vacation' ? 'bg-[#e8f1fb] text-[#24476b] ring-1 ring-[#b8cee5]' : scheduleTone(displayStatus))}>
            {statusCopy}
          </Badge>}
        </div>
        {compact ? (
          <dl className='pwa-schedule-roster col-span-2' aria-label={`График сотрудников: ${formatDateLabel(date)}`}>
            <div className='pwa-schedule-roster-row is-own'>
              <dt>Вы</dt>
              <dd className='pwa-schedule-own-status' data-status={displayStatus ?? 'missing'}>
                <span>{displayStatus === 'vacation' ? 'Отпуск' : displayStatus === 'working' ? 'Работаете' : displayStatus === 'off' ? 'Выходной' : 'График не отмечен'}</span>
                {canEdit && <button
                  type='button'
                  className='pwa-schedule-edit-link'
                  aria-label={ownVacation ? 'Изменить мой отпуск' : ownEntry ? 'Изменить мой день' : 'Выбрать мой день'}
                  onClick={() => ownVacation ? openVacationEditor(ownVacation) : setEditingScheduleDate(date)}
                >
                  <Pencil className='h-3.5 w-3.5' aria-hidden='true' />
                  {ownVacation || ownEntry ? 'Изменить' : 'Выбрать'}
                </button>}
              </dd>
            </div>
            {colleagueRows.map(({ person, entry }) => {
              const vacation = departmentVacationForDate(date, person.id);
              return <div className='pwa-schedule-roster-row' key={person.id}>
                <dt>{personDisplayName(person.name)}</dt>
                <dd data-status={vacation ? 'vacation' : entry?.status ?? 'missing'}>{vacation ? 'Отпуск' : entry?.status === 'working' ? 'Работает' : entry?.status === 'off' ? 'Выходной' : 'График не отмечен'}</dd>
              </div>;
            })}
          </dl>
        ) : (
          <div className='pwa-schedule-day-people min-w-0 mt-2'>
            {peopleCopy && <p className='m-0 text-sm font-semibold leading-snug text-slate-600'>{peopleCopy}</p>}
            {!ownVacation && unfilledNames && <p className='pwa-schedule-unfilled'>Не отметили график: {unfilledNames}</p>}
          </div>
        )}

        {!compact && vacationNames && (
          <p className={cn(
            'rounded-lg bg-[#eef5fc] px-2 py-1.5 text-xs font-extrabold text-[#365b7d]',
            compact ? 'col-span-2 m-0' : 'mt-2',
          )}>
            В отпуске: {vacationNames}
          </p>
        )}

        {!compact && canEdit ? (
          <Button
            type='button'
            className='employee-material-secondary-action mt-3 h-11 w-full rounded-xl text-sm font-extrabold'
            onClick={() => ownVacation ? openVacationEditor(ownVacation) : setEditingScheduleDate(date)}
          >
            {ownVacation ? 'Изменить отпуск' : ownEntry ? 'Изменить мой день' : 'Выбрать день'}
          </Button>
        ) : !compact ? (
          <p className='mt-2 text-center text-xs font-bold text-slate-400'>Прошедший день доступен только для просмотра</p>
        ) : null}
      </div>
    );
  }

  const setMobileNavigationHidden = mobileNavigation?.setNavigationHidden;
  useEffect(() => {
    setMobileNavigationHidden?.(Boolean(bulkScheduleMode || bulkScheduleConfirmOpen || bulkScheduleExitConfirmOpen || editingScheduleDate || pendingScheduleChange || vacationEditorOpen));
    return () => setMobileNavigationHidden?.(false);
  }, [setMobileNavigationHidden, bulkScheduleMode, bulkScheduleConfirmOpen, bulkScheduleExitConfirmOpen, editingScheduleDate, pendingScheduleChange, vacationEditorOpen]);

  function openVacationEditor(vacation?: EmployeeVacation | null) {
    workflowEvent('vacation_editor','opened');
    const initialDate = selectedScheduleDate >= today ? selectedScheduleDate : today;
    setEditingVacation(vacation ?? null);
    setVacationFrom(vacation?.dateFrom ?? initialDate);
    setVacationTo(vacation?.dateTo ?? initialDate);
    setEditingScheduleDate(null);
    setVacationEditorOpen(true);
  }

  async function saveVacation() {
    if (preview) { preview.blocked(); return; }
    const finishAudit = beginEmployeeOperation('vacation_save',{period:vacationFrom});
    setError('');
    setMessage('');
    setIsSaving(true);
    try {
      const response = await request('/api/employee/workday/vacations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: editingVacation ? 'update' : 'create',
          id: editingVacation?.id,
          dateFrom: vacationFrom,
          dateTo: vacationTo,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось сохранить отпуск');
      if (!isRecord(payload.vacation)) throw new Error('Сервер вернул неполные данные отпуска');
      finishAudit('completed');
      const savedVacation = payload.vacation as EmployeeVacation;
      setOwnVacationsState((current) => [...current.filter((item) => item.id !== savedVacation.id), savedVacation]);
      setDepartmentVacationsState((current) => [...current.filter((item) => item.id !== savedVacation.id), { ...savedVacation, user }]);
      setVacationEditorOpen(false);
      setEditingVacation(null);
      setSelectedScheduleDate(vacationFrom);
      setCalendarMonth(monthKeyFromDate(vacationFrom));
      setMessage(editingVacation ? 'Отпуск изменён' : 'Отпуск отмечен в графике');
    } catch (reason) {
      finishAudit('failed',navigator.onLine ? 'request' : 'network');
      setAuditedError(reason instanceof Error ? reason.message : 'Не удалось сохранить отпуск');
    } finally {
      setIsSaving(false);
    }
  }

  async function cancelVacation() {
    if (preview) { preview.blocked(); return; }
    if (!editingVacation) return;
    const finishAudit = beginEmployeeOperation('vacation_cancel',{period:editingVacation.dateFrom});
    setError('');
    setMessage('');
    setIsSaving(true);
    try {
      const response = await request('/api/employee/workday/vacations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel', id: editingVacation.id }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось отменить отпуск');
      finishAudit('completed');
      setOwnVacationsState((current) => current.filter((item) => item.id !== editingVacation.id));
      setDepartmentVacationsState((current) => current.filter((item) => item.id !== editingVacation.id));
      setVacationEditorOpen(false);
      setEditingVacation(null);
      setMessage('Отпуск удалён из графика');
    } catch (reason) {
      finishAudit('failed',navigator.onLine ? 'request' : 'network');
      setAuditedError(reason instanceof Error ? reason.message : 'Не удалось отменить отпуск');
    } finally {
      setIsSaving(false);
    }
  }

  async function updateSchedule(date: string, status: 'working' | 'off', confirmCoverageImpact = false) {
    if (preview) { preview.blocked(); return; }
    const finishAudit = beginEmployeeOperation('schedule_save',{period:date});
    setError('');
    setMessage('');
    setIsSaving(true);
    try {
      const response = await request('/api/employee/workday/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, status, confirmCoverageImpact }),
      });
      const payload = await response.json();
      if (
        response.status === 409
        && isRecord(payload)
        && payload.code === 'SCHEDULE_COVERAGE_CONFIRMATION_REQUIRED'
        && isRecord(payload.coverage)
        && isRecord(payload.copy)
      ) {
        setEditingScheduleDate(null);
        setPendingScheduleChange({
          date,
          status,
          coverage: payload.coverage as unknown as ScheduleCoverage,
          copy: payload.copy as PendingScheduleChange['copy'],
        });
        finishAudit('confirmation');
        return;
      }
      if (!response.ok) throw new Error(payload.error || 'Не удалось обновить график');
      if (!applySchedulePayload(payload)) throw new Error('Сервер вернул неполные данные графика');
      finishAudit('completed');
      setPendingScheduleChange(null);
      setEditingScheduleDate(null);
      setMessage(status === 'working' ? 'Рабочий день сохранён' : 'Выходной сохранён');
    } catch (reason) {
      finishAudit('failed',navigator.onLine ? 'request' : 'network');
      setAuditedError(reason instanceof Error ? reason.message : 'Не удалось обновить график');
    } finally {
      setIsSaving(false);
    }
  }

  function startBulkSchedule() {
    if (!scheduleMonthLoaded) return;
    workflowEvent('schedule_bulk','opened',undefined,calendarMonth);
    setError(''); setMessage('');
    const original = Object.fromEntries(calendarDays
      .filter(cell => cell.inMonth && canEditOwnScheduleDate(cell.date) && !ownVacationForDate(cell.date))
      .map(cell => [cell.date, ownScheduleByDate.get(cell.date)?.status ?? null])) as Record<string, BulkScheduleStatus | null>;
    setBulkOriginalStatuses(original);
    setBulkScheduleDraft({});
    setBulkScheduleTool('working');
    setScheduleMode('month');
    setBulkScheduleConfirmOpen(false);
    setBulkScheduleMode(true);
  }

  function cancelBulkSchedule(stage:'cancelled'|'closed'='cancelled') {
    workflowEvent('schedule_bulk',stage,undefined,calendarMonth);
    setBulkScheduleMode(false);
    setBulkScheduleConfirmOpen(false);
    setBulkScheduleExitConfirmOpen(false);
    setBulkScheduleDraft({});
    setBulkOriginalStatuses({});
  }

  function toggleBulkScheduleDate(date: string) {
    if (isSaving || !bulkEditableDates.includes(date)) return;
    setBulkScheduleDraft(current => toggleSchedulePlanDate(bulkOriginalStatuses, current, date, bulkScheduleTool));
  }

  async function saveBulkSchedule() {
    if (preview) { preview.blocked(); return; }
    if (isSaving || bulkScheduleChanges.length === 0) return;
    const finishAudit = beginEmployeeOperation('schedule_save',{period:calendarMonth});
    setError('');
    setMessage('');
    setIsSaving(true);
    try {
      const response = await request('/api/employee/workday/schedule/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ monthKey: calendarMonth, mode: 'plan', changes: bulkScheduleChanges, confirmed: true }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status === 409) await syncScheduleState();
        throw new Error(isRecord(payload) && typeof payload.error === 'string' ? payload.error : 'Не удалось сохранить график');
      }
      finishAudit('completed');
      cancelBulkSchedule('closed');
      await syncScheduleState();
      setMessage('График сохранён');
    } catch (reason) {
      finishAudit('failed',navigator.onLine ? 'request' : 'network');
      setAuditedError(reason instanceof Error ? reason.message : 'Не удалось сохранить график');
      setBulkScheduleConfirmOpen(false);
    } finally {
      setIsSaving(false);
    }
  }

  async function saveWeekSheet(draft: Record<string, WeekSheetStatus | null>) {
    if (preview) { preview.blocked(); return; }
    const requests = weekSheetRequests(weekSheetChanges(weekDays, draft));
    if (requests.length === 0) { setWeekSheetOpen(false); return; }
    const finishAudit = beginEmployeeOperation('schedule_save', { period: requests[0].weekStart });
    setWeekSheetError('');
    setWeekSheetSaving(true);
    try {
      for (const item of requests) {
        const response = await request('/api/employee/workday/schedule/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ monthKey: item.monthKey, weekStart: item.weekStart, mode: 'plan', changes: item.changes, confirmed: true }),
        });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          if (response.status === 409) await syncScheduleState();
          throw new Error(isRecord(payload) && typeof payload.error === 'string' ? payload.error : 'Не удалось сохранить график');
        }
      }
      finishAudit('completed');
      await syncScheduleState();
      setWeekSheetOpen(false);
      setMessage('График сохранён');
    } catch (reason) {
      finishAudit('failed', navigator.onLine ? 'request' : 'network');
      setWeekSheetError(reason instanceof Error ? reason.message : 'Не удалось сохранить график');
    } finally {
      setWeekSheetSaving(false);
    }
  }

  function openMonthFromWeekSheet() {
    setWeekSheetOpen(false);
    const first = weekDays.find((day) => !day.vacation && !day.status)?.date ?? weekDays[0]?.date ?? today;
    setActiveTab('schedule');
    setScheduleMode('month');
    setCalendarMonth(monthKeyFromDate(first));
    setSelectedScheduleDate(first);
    setPendingMonthBulk(true);
  }

  async function declineScheduleReplacement(date: string) {
    if (preview) { preview.blocked(); return; }
    const finishAudit = beginEmployeeOperation('schedule_save',{period:date});
    setError('');
    setMessage('');
    setIsSaving(true);
    try {
      const response = await request('/api/employee/workday/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, action: 'decline_replacement' }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось сохранить ответ');
      if (!applySchedulePayload(payload)) throw new Error('Сервер вернул неполные данные графика');
      finishAudit('completed');
      setMessage('Ответ сохранён');
    } catch (reason) {
      finishAudit('failed',navigator.onLine ? 'request' : 'network');
      setAuditedError(reason instanceof Error ? reason.message : 'Не удалось сохранить ответ');
    } finally {
      setIsSaving(false);
    }
  }

  function openQrStart() {
    setError('');
    setMessage('');
    if (workDay) return;
    if (unfinished) {
      setError('Сначала закройте предыдущий рабочий день');
      return;
    }
    if (user.department !== 'retail' && user.department !== 'wholesale' && user.department !== 'procurement') {
      setError('QR-старт доступен только для розницы, опта и закупок');
      return;
    }
    setQrDepartmentConfirmed(null);
    setWorkdayStartIntentId(null);
    setStartShiftCodes(null);
    setRecommendedStartShiftCodes([]);
    setStartRecommendationHint('');
    setShiftSelectionHint('Выберите свою смену на сегодня.');
    workflowEvent('qr','opened');
    setQrScannerOpen(true);
    if (usesWorkdayQrPhotoFallback(user)) qrPhotoRef.current?.openCamera();
  }

  async function handleQrAccepted({ department, qrPayload }: { department: string; qrPayload: string }) {
    if (preview) { preview.blocked(); return; }
    setQrScannerOpen(false);
    setMessage('');
    setError('');
    setIsSaving(true);
    try {
      const response = await request('/api/employee/workday/start-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qrPayload }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось подтвердить QR-код');
      if (payload.alreadyStarted) {
        window.location.reload();
        return;
      }
      if (typeof payload.startIntentId !== 'string') throw new Error('Сервер не подтвердил начало рабочего дня');
      if (needsWorkdayEndReminder(user) || usesRetailCashHandover(user)) {
        await startWorkDay('other', department, payload.startIntentId);
        return;
      }
      setQrDepartmentConfirmed(department);
      setWorkdayStartIntentId(payload.startIntentId);
      setStartShiftCodes(Array.isArray(payload.shiftSelection?.allowedShiftCodes) ? payload.shiftSelection.allowedShiftCodes : null);
      setRecommendedStartShiftCodes(Array.isArray(payload.shiftSelection?.recommendedShiftCodes) ? payload.shiftSelection.recommendedShiftCodes : []);
      setStartRecommendationHint(typeof payload.shiftSelection?.recommendationHint === 'string' ? payload.shiftSelection.recommendationHint : '');
      setShiftSelectionHint(typeof payload.shiftSelectionHint === 'string' ? payload.shiftSelectionHint : 'Выберите свою смену на сегодня.');
      setShiftPickerOpen(true);
    } catch (reason) {
      setQrDepartmentConfirmed(null);
      setWorkdayStartIntentId(null);
      setStartShiftCodes(null);
      setRecommendedStartShiftCodes([]);
      setStartRecommendationHint('');
      setError(reason instanceof Error ? reason.message : 'Не удалось подтвердить QR-код');
    } finally {
      setIsSaving(false);
    }
  }

  async function openShiftCorrection() {
    setError('');
    setMessage('');
    setIsSaving(true);
    try {
      const response = await request('/api/employee/workday/change-shift', { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось проверить доступные смены');
      if (!payload.canCorrect || !Array.isArray(payload.allowedShiftCodes) || payload.allowedShiftCodes.length === 0) {
        setShiftCorrectionState({ canCorrect: false, allowedShiftCodes: [], hint: '' });
        return;
      }
      setShiftCorrectionState(payload as ShiftCorrectionState);
      setShiftCorrectionCodes(payload.allowedShiftCodes);
      setShiftCorrectionHint(typeof payload.hint === 'string' ? payload.hint : 'Выберите правильную смену.');
      setShiftCorrectionOpen(true);
      workflowEvent('shift_change','opened');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось открыть исправление смены');
    } finally {
      setIsSaving(false);
    }
  }

  useEffect(() => {
    if (!activeWorkDay || preview || !canShiftMenu) return;
    let cancelled = false;
    const load = async () => {
      try {
        const response = await request('/api/employee/workday/change-shift?live=1', { cache: 'no-store' });
        if (!response.ok) return;
        const payload = await response.json();
        if (cancelled) return;
        setMineHint(payload.hint ?? null);
        setLiveShiftOptions(Array.isArray(payload.options) ? payload.options : []);
      } catch { /* the hint is optional */ }
    };
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 60_000);
    return () => { cancelled = true; window.clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(activeWorkDay), workDay?.shiftCode, canShiftMenu]);

  async function stayUntilLater(toShiftCode: string) {
    if (preview) { preview.blocked(); return; }
    setIsSaving(true);
    try {
      const response = await request('/api/employee/workday/change-shift', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ toShiftCode, live: true }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Не удалось продлить смену');
      window.location.reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось продлить смену');
    } finally {
      setIsSaving(false);
    }
  }

  async function openMineShift() {
    setMineShiftError('');
    setMineShiftPick(null);
    setMineShiftOptions(null);
    setMineShiftOpen(true);
    try {
      const response = await request('/api/employee/workday/change-shift?live=1', { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось проверить смены');
      setMineShiftOptions(Array.isArray(payload.options) ? payload.options : []);
    } catch (reason) {
      setMineShiftOptions([]);
      setMineShiftError(reason instanceof Error ? reason.message : 'Не удалось проверить смены');
    }
  }

  async function confirmMineShift() {
    if (!mineShiftPick) return;
    if (preview) { preview.blocked(); return; }
    setMineShiftError('');
    setIsSaving(true);
    try {
      const response = await request('/api/employee/workday/change-shift', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toShiftCode: mineShiftPick, live: true }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось изменить смену');
      setMineShiftOpen(false);
      window.location.reload();
    } catch (reason) {
      setMineShiftError(reason instanceof Error ? reason.message : 'Не удалось изменить смену');
    } finally {
      setIsSaving(false);
    }
  }

  async function correctShift(toShiftCode: string) {
    workflowEvent('shift_change','submit_clicked');
    if (preview) { preview.blocked(); return; }
    setError('');
    setMessage('');
    setIsSaving(true);
    try {
      const response = await request('/api/employee/workday/change-shift', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toShiftCode }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось исправить смену');
      setShiftCorrectionOpen(false);
      window.location.reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось исправить смену');
    } finally {
      setIsSaving(false);
    }
  }

  async function chooseShiftAfterQr(value: string) {
    workflowEvent('qr','confirmed_choice');
    setSelectedShift(value);
    if (preview) { preview.blocked(); return; }
    if (value && qrDepartmentConfirmed && !workDay && !isSaving) {
      setShiftPickerOpen(false);
      await startWorkDay(value, qrDepartmentConfirmed);
    }
  }

  async function startWorkDay(shiftCodeOverride = selectedShift, qrDepartmentOverride = qrDepartmentConfirmed, startIntentOverride = workdayStartIntentId) {
    if (preview) { preview.blocked(); return; }
    setError('');
    setMessage('');
    if (!qrDepartmentOverride) {
      setError('Сначала отсканируйте QR-код отдела');
      return;
    }
    if (qrDepartmentOverride !== user.department) {
      setError('QR-код не совпадает с вашим отделом');
      return;
    }
    if (!shiftCodeOverride) {
      setError('Выберите смену перед началом рабочего дня');
      return;
    }
    if (!startIntentOverride) {
      setError('QR-подтверждение не найдено. Отсканируйте код ещё раз.');
      return;
    }
    const finishAudit = beginEmployeeOperation('day_start',{period:today});
    setIsSaving(true);
    try {
      const response = await request('/api/employee/workday/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shiftCode: shiftCodeOverride, comment, startIntentId: startIntentOverride }),
      });
      const payload = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          setQrDepartmentConfirmed(null);
          setWorkdayStartIntentId(null);
        }
        throw new Error(payload.error || 'Не удалось начать рабочий день');
      }
      // Safari/PWA can retain pre-start values in part of the React tree even
      // after the workday response is applied. Use the same full reload that
      // reliably refreshes these values when the employee does it manually.
      finishAudit('completed');
      try { sessionStorage.setItem('mobo-after-start', JSON.stringify({ date: today, marked: payload.scheduleMarked === true })); } catch { /* the weekly question is optional */ }
      window.location.reload();
      return;
    } catch (reason) {
      finishAudit('failed',navigator.onLine ? 'request' : 'network');
      setAuditedError(reason instanceof Error ? reason.message : 'Не удалось начать рабочий день');
    } finally {
      setIsSaving(false);
    }
  }

  async function finishWorkDay() {
    const finishAudit = beginEmployeeOperation('day_end',{period:today,disabled:!!preview});
    setError('');
    setMessage('');
    if (shiftControlEnabled && showShiftControl && handoverTask && !isHandoverDone) {
      finishAudit('failed','prerequisite');
      setAuditedError('Сначала сдайте смену');
      setShowFullShiftPlan(false);
      if (canActOnShiftTask(handoverTask)) startHandoverWizard(handoverTask);
      return;
    }
    setIsSaving(true);
    try {
      if (preview) { preview.blocked(); return; }
      const response = await request('/api/employee/workday/finish', { method: 'POST' });
      const payload = await response.json();
      if (!response.ok) {
        if (payload.code === 'OPEN_REQUIRED_ISSUES') {
          finishAudit('failed','prerequisite');
          setCloseBlocked(true);
          if (Array.isArray(payload.issues)) setRequiredIssuesState(payload.issues);
          if (!payload.issues?.some?.((issue: RequiredWorkdayIssue) => issue.ruleKey === 'kkm_shift_not_closed')) setCloseBlockedSheetOpen(true);
          return;
        }
        throw new Error(payload.error || 'Не удалось завершить рабочий день');
      }
      if (payload.workDay.date === today) setWorkDay(payload.workDay);
      finishAudit('completed');
      setUnfinished(null);
      setNow(new Date());
      await syncCurrentWorkdayState(true);
      setMessage('');
    } catch (reason) {
      finishAudit('failed',navigator.onLine ? 'request' : 'network');
      setAuditedError(reason instanceof Error ? reason.message : 'Не удалось завершить рабочий день');
    } finally {
      setIsSaving(false);
    }
  }

  async function finishUnfinishedWorkDay() {
    workflowEvent('old_day_close','submit_clicked');
    if (preview) { preview.blocked(); return; }
    if (!previousWorkDay) return;
    setError('');
    setMessage('');
    if (!staleCloseReason) {
      setError('Выберите причину закрытия предыдущего дня без сдачи смены');
      return;
    }
    if (staleCloseReason === 'other' && !staleCloseComment.trim()) {
      setError('Коротко опишите причину');
      return;
    }
    setIsSaving(true);
    try {
      const response = await request('/api/employee/workday/finish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workDayId: previousWorkDay.id,
          closeStale: true,
          staleCloseReason,
          staleCloseComment,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        if (payload.code === 'OPEN_REQUIRED_ISSUES') {
          setCloseBlocked(true);
          if (Array.isArray(payload.issues)) setRequiredIssuesState(payload.issues);
          if (!payload.issues?.some?.((issue: RequiredWorkdayIssue) => issue.ruleKey === 'kkm_shift_not_closed')) setCloseBlockedSheetOpen(true);
          return;
        }
        throw new Error(payload.error || 'Не удалось завершить предыдущий рабочий день');
      }
      setUnfinished(null);
      setStaleCloseOpen(false);
      setStaleCloseReason('');
      setStaleCloseComment('');
      setNow(new Date());
      await syncCurrentWorkdayState(true);
      setMessage(payload.staleClosed ? 'Предыдущий рабочий день закрыт' : 'Рабочий день завершён');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось завершить предыдущий рабочий день');
    } finally {
      setIsSaving(false);
    }
  }

  async function requestCloseException() {
    workflowEvent('deviation','submit_clicked');
    if (preview) { preview.blocked(); return; }
    if (!closeExceptionReason) {
      setError('Выберите техническую причину');
      return;
    }
    if (closeReasonRequiresComment(closeExceptionReason) && !closeExceptionComment.trim()) {
      setError('Коротко опишите, почему исправить сейчас невозможно');
      return;
    }
    setIsSaving(true);
    setError('');
    try {
      const response = await request('/api/employee/workday/close-exception', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reasonCode: closeExceptionReason, comment: closeReasonRequiresComment(closeExceptionReason) ? closeExceptionComment : '' }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось отправить запрос');
      setCloseExceptionRequestState(payload.request);
      setMessage(payload.created === false ? 'Запрос уже ожидает решения' : 'Запрос отправлен');
      await syncCurrentWorkdayState(true);
      setCloseResolutionOpen(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось отправить запрос');
    } finally {
      setIsSaving(false);
    }
  }

  async function requestCashEncashmentException() {
    workflowEvent('deviation','submit_clicked');
    if (preview) { preview.blocked(); return; }
    if (!cashEncashmentExceptionReason) {
      setError('Выберите причину');
      return;
    }
    if (!cashEncashmentExceptionComment.trim()) {
      setError('Коротко укажите, где сейчас деньги');
      return;
    }
    setIsSaving(true);
    setError('');
    try {
      const response = await request('/api/employee/workday/cash-encashment-exception', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: cashEncashmentExceptionReason, comment: cashEncashmentExceptionComment }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось отправить запрос');
      setCashEncashmentExceptionRequestState(payload.request);
      setShowCashEncashmentExceptionForm(false);
      setEncashmentDetailsOpen(false);
      setEncashmentResumePending(false);
      setMessage(payload.created === false ? 'Запрос уже ожидает решения' : 'Запрос отправлен');
      await syncCurrentWorkdayState(true);
      setActiveHandoverTaskId(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось отправить запрос');
    } finally {
      setIsSaving(false);
    }
  }

  const viewedEditor=useRef<string|null>(null);
  useEffect(()=>{if(preview)return;const before=viewedEditor.current;if(before&&before!==editingScheduleDate)workflowEvent('schedule_editor','closed',undefined,before);if(editingScheduleDate&&editingScheduleDate!==before)workflowEvent('schedule_editor','opened',undefined,editingScheduleDate);viewedEditor.current=editingScheduleDate;},[editingScheduleDate,Boolean(preview)]);
  useEffect(()=>{if(preview||!error){auditedErrorMessage.current=null;return;}const already=auditedErrorMessage.current===error;auditedErrorMessage.current=null;if(!already)workflowEvent('workday','error_shown');},[error,Boolean(preview)]);
  useEmployeeScreenLayer(openShiftTaskId?{dialog:'form',form:'task',taskId:openShiftTaskId}:activeHandoverTaskId?{dialog:'form',form:'handover',taskId:activeHandoverTaskId}:cashOperationDraft.direction?{dialog:'form',form:'cash',direction:cashOperationDraft.direction}:editingScheduleDate?{dialog:'form',form:'schedule',date:editingScheduleDate}:vacationEditorOpen?{dialog:'form',form:'vacation'}:bulkScheduleMode?{dialog:'form',form:'schedule_bulk'}:null,50);
  useEffect(()=>{
    if(!preview?.followScreen)return;
    const c=preview.deviceSnapshot?.connections.find(c=>c.id===preview.deviceSnapshot?.selectedId);
    const screen=c?.live?c.runtime?.screen:null;if(!screen)return;
    if(screen.dialog==='form'){
      if(screen.form==='qr'){setQrScannerOpen(true);return;}
      if(screen.form==='task'&&screen.taskId){const task=shiftControlState?.tasks.find(t=>t.id===screen.taskId);if(task&&openShiftTaskId!==task.id)openShiftTaskForm(task);}
      if(screen.form==='handover'&&screen.taskId){const task=shiftControlState?.tasks.find(t=>t.id===screen.taskId);if(task&&activeHandoverTaskId!==task.id)startHandoverWizard(task);}
      if(screen.form==='schedule'&&screen.date)setEditingScheduleDate(screen.date);
      if(screen.form==='vacation')setVacationEditorOpen(true);
      if(screen.form==='schedule_bulk'&&!bulkScheduleMode)startBulkSchedule();
      if(screen.form==='cash'&&screen.direction)setCashOperationDraft(d=>d.direction===screen.direction?d:{direction:screen.direction!,amount:'',comment:'',idempotencyKey:''});
    }else{setQrScannerOpen(false);setOpenShiftTaskId(null);setActiveHandoverTaskId(null);setEditingScheduleDate(null);setVacationEditorOpen(false);if(cashOperationDraft.direction)setCashOperationDraft({direction:null,amount:'',comment:'',idempotencyKey:''});}
  },[preview?.followScreen,preview?.deviceSnapshot]);

  function updateShiftTaskDraft(taskId: number, patch: Partial<ShiftTaskDraft>) {
    setShiftTaskDrafts((current) => ({
      ...current,
      [taskId]: { ...emptyShiftTaskDraft(), ...current[taskId], ...patch },
    }));
    setShiftTaskErrors((current) => ({ ...current, [taskId]: {} }));
  }

  function openShiftTaskForm(task: ShiftControlTask) {
    workflowEvent('task_form',openShiftTaskId===task.id?'closed':'opened',task.id);
    setOpenShiftTaskId((current) => (current === task.id ? null : task.id));
    setShiftTaskDrafts((current) => ({
      ...current,
      [task.id]: current[task.id] ?? emptyShiftTaskDraft(task),
    }));
    setShiftTaskErrors((current) => ({ ...current, [task.id]: {} }));
  }

  function closeShiftTaskSheet() {
    if (isSaving) return;
    workflowEvent('task_form','closed',openShiftTaskId||undefined);
    setOpenShiftTaskId(null);
    setEditingShiftTaskId(null);
    setShiftTaskDrafts((current) => {
      const next = { ...current };
      if (openShiftTaskId !== null) delete next[openShiftTaskId];
      return next;
    });
    setShiftTaskErrors((current) => {
      const next = { ...current };
      if (openShiftTaskId !== null) delete next[openShiftTaskId];
      return next;
    });
  }

  function editCompletedShiftTask(task: ShiftControlTask) {
    if (!activeWorkDay || task.category === 'handover' || task.category === 'closing') return;
    workflowEvent('task_form','opened',task.id);
    setEditingShiftTaskId(task.id);
    setOpenShiftTaskId(task.id);
    setShiftTaskDrafts((current) => ({ ...current, [task.id]: emptyShiftTaskDraft(task) }));
    setShiftTaskErrors((current) => ({ ...current, [task.id]: {} }));
    setShowFullShiftPlan(true);
    setError('');
    setMessage('');
  }

  function firstIncompleteHandoverStep(draft: HandoverDraft) {
    const steps = buildHandoverSteps(draft);
    const index = steps.findIndex((step) => getHandoverStepError(step, draft));
    return index === -1 ? Math.max(0, steps.length - 1) : index;
  }

  function startHandoverWizard(task: ShiftControlTask) {
    workflowEvent('handover_form','opened',task.id);
    try { handoverAuditAttempt.current = crypto.randomUUID(); } catch { handoverAuditAttempt.current = undefined; }
    const restoredDraft = isRecord(task.handoverData) ? draftFromHandoverData(task.handoverData) : emptyHandoverDraft();
    const external = externalCashSinceCount(
      cashOperationsState.map(operation => ({ ...operation, separate: operation.separate === true })),
      shiftControlState.run?.workDayEntryId ?? activeWorkDay?.id ?? 0,
      handoverCashBoundary(task.handoverData),
    );
    if (external.some(operation => operation.status !== 'posted_1c_pair')) {
      setError('Отдельная инкассация ещё не подтверждена. Проверьте её статус и откройте сдачу снова.');
      void syncCurrentWorkdayState(true);
      return;
    }
    setHandoverExternalCashIds(external.map(operation => operation.id).join(','));
    if (external.length) {
      restoredDraft.personalCashBalance = '';
      restoredDraft.encashmentAmount = '';
      restoredDraft.encashmentDirection = '';
      restoredDraft.encashmentDocumentPhoto = null;
      if (external.some(operation => operation.direction === 'phone_reserve')) restoredDraft.reserveCashBalance = '';
    }

    setActiveHandoverTaskId(task.id);
    setHandoverDraft(restoredDraft);
    setHandoverSavedDraft(restoredDraft);
    setHandoverStep(firstIncompleteHandoverStep(restoredDraft));
    setHandoverAttemptedStep(null);
    setHandoverSaveError('');
    setEncashmentDetailsOpen(false);
    setEncashmentResumePending(false);
    setShowCashEncashmentExceptionForm(false);
    setShowFullShiftPlan(false);
    setError('');
    setMessage('');
  }

  function closeHandoverSheet() {
    if (isSaving) return;
    if (!hasUnsavedHandoverChanges(handoverDraft, handoverSavedDraft)) {
      confirmHandoverExit();
      return;
    }
    setHandoverExitPromptOpen(true);
  }

  function confirmHandoverExit() {
    if (isSaving) return;
    workflowEvent('handover_form','closed',activeHandoverTaskId||undefined);
    setHandoverExitPromptOpen(false);
    setActiveHandoverTaskId(null);
    setHandoverDraft(handoverSavedDraft);
    setHandoverAttemptedStep(null);
    setHandoverSaveError('');
    setEncashmentDetailsOpen(false);
    setEncashmentResumePending(false);
    setShowCashEncashmentExceptionForm(false);
  }

  function updateHandoverDraft(patch: Partial<HandoverDraft>) {
    setHandoverDraft((current) => ({ ...current, ...patch }));
    setHandoverSaveError('');
  }

  async function openCashOperation(direction: CashOperation['direction']) {
    if (cashTransferInFlightRef.current) { setMessage('Инкассация отправляется. Не вводите её повторно.'); return; }
    try {
      const pending = (await listEmployeeCashOutboxItems()).find(item => item.userId === user.id && !item.metadataSaved);
      if (pending) {
        if (pending.duplicateOf) {
          setCashDuplicateItem(pending);
          setCashOperationDraft({ direction: pending.direction as CashOperation['direction'], amount: pending.amount, comment: pending.comment, idempotencyKey: pending.id });
        } else { setMessage(isEmployeeCashPhotoVolatile(pending.id) ? 'Повторяем отправку исходного фото. Новый снимок не нужен.' : 'Инкассация сохранена на телефоне. Дождитесь отправки.'); void flushCashOutbox(true); }
        return;
      }
    } catch { /* Server duplicate protection still applies without local storage. */ }
    cashFormHiddenAtRef.current = null;
    cashPhotoPickerActiveRef.current = false;
    setCashFormFocused(false);
    const cashDraftKey=createIdempotencyKey();
    workflowEvent('cash_form','opened',undefined,undefined,cashDraftKey);
    setCashOperationDraft({ direction, amount: '', comment: '', idempotencyKey: cashDraftKey, baselineId: cashOperationsState.filter(row => row.workDayEntryId === activeWorkDay?.id && row.direction === direction && row.status !== 'cancelled').reduce<number | null>((latest, row) => Math.max(latest ?? 0, row.id), null) });
    setError('');
    setMessage('');
    // Start before capture, without delaying or disabling the camera.
    setCashStorageUnavailable(false);
    void prepareEmployeeCashStorage().then(ready => setCashStorageUnavailable(!ready));
  }

  function resetCashOperationDraft(showNotice = false, stage:'cancelled'|'closed'='cancelled') {
    workflowEvent('cash_form',showNotice?'reset_by_app':stage,undefined,undefined,cashOperationDraft.idempotencyKey||undefined);
    cashFormHiddenAtRef.current = null;
    cashPhotoPickerActiveRef.current = false;
    setCashFormFocused(false);
    setCashOperationDraft({ direction: null, amount: '', comment: '', idempotencyKey: '' });
    if (showNotice) setMessage('Незавершённая инкассация сброшена. Деньги не учтены.');
  }

  function handleCashPhotoPickerReturn(file: File | null) {
    workflowEvent('cash_photo',file?'photo_selected':'photo_cancelled',undefined,undefined,cashOperationDraft.idempotencyKey||undefined);
    cashPhotoPickerActiveRef.current = false;
    const hiddenAt = cashFormHiddenAtRef.current;
    if (!file && hiddenAt !== null && Date.now() - hiddenAt >= CASH_FORM_BACKGROUND_RESET_MS) {
      resetCashOperationDraft(true);
      return;
    }
    cashFormHiddenAtRef.current = null;
    if (file) void submitCashOperation(file);
  }

  async function submitCashOperation(file: File | null) {
    if (preview) { preview.blocked(); return; }
    if (!cashOperationDraft.direction) return;
    if (!file) return;
    if (cashTransferInFlightRef.current) { setError('Инкассация уже отправляется. Дождитесь ответа.'); return; }
    if (!activeWorkDay) {
      setError('Сначала начните рабочий день');
      return;
    }

    const amount = parseMoneyInput(cashOperationDraft.amount);
    if (amount === null) {
      setError('Укажите сумму перед фото');
      return;
    }

    // Reserve the attempt before reading the capture. Otherwise a second tap
    // or dismissal can race the asynchronous image validation/hash.
    cashTransferInFlightRef.current = true;
    setIsSaving(true);
    setCashPhotoUploaded(false);
    setError('');
    let photoIntent: Awaited<ReturnType<typeof prepareEmployeeCashPhoto>>;
    try { photoIntent = await prepareEmployeeCashPhoto(file, cashOperationDraft.baselineId ?? null); }
    catch (reason) {
      cashTransferInFlightRef.current = false;
      setIsSaving(false);
      setError(reason instanceof Error ? reason.message : 'Не удалось прочитать фото');
      return;
    }
    const outboxItem: EmployeeCashOutboxItem = {
      ...photoIntent,
      metadataFirst: cashMetadataFirstEnabled,
      id: cashOperationDraft.idempotencyKey,
      userId: user.id,
      workDayEntryId: activeWorkDay.id,
      workDayDate: activeWorkDay.date,
      createdAt: new Date().toISOString(),
      url: '/api/employee/cash-operations',
      direction: cashOperationDraft.direction,
      amount: cashOperationDraft.amount,
      comment: cashOperationDraft.comment,
      photo: file,
      photoName: file.name || `cash-operation-${cashOperationDraft.idempotencyKey}.jpg`,
      photoType: photoIntent.photoType || file.type || 'image/jpeg',
      lastError: '',
    };
    let savedLocally = false;
    let formReleased = false;
    const releaseSavedForm = () => {
      if (formReleased) return;
      formReleased = true;
      try { workflowEvent('cash_form','closed',undefined,undefined,outboxItem.id); } catch { /* A journal fault must never interrupt the verified financial acknowledgement. */ }
      setCashOperationDraft({ direction: null, amount: '', comment: '', idempotencyKey: '' });
      setUploadProgress(null);
      setIsSaving(false);
      setMessage(isEmployeeCashPhotoVolatile(outboxItem.id) ? 'Сумма сохранена. Дождитесь подтверждения фото.' : 'Фото сохранено');
      // Metadata acknowledgement does not acknowledge the independent photo.
      if (outboxItem.protocol !== 2) void removeEmployeeCashOutboxItem(outboxItem.id).then(refreshCashOutboxCount).catch(() => {});
    };
    try {
      try {
        await saveEmployeeCashOutboxItem(outboxItem);
        savedLocally = true;
        setCashStorageUnavailable(false);
        await refreshCashOutboxCount();
        if (outboxItem.protocol === 2 && outboxItem.metadataFirst !== false) releaseSavedForm();
      } catch {
        savedLocally = false;
        await refreshCashOutboxCount();
      }
      // The original is retained even if disk storage failed. Money and photo
      // remain independent; only an exact photo receipt clears the retained file.
      const sendingItem = outboxItem;
      const result = await uploadCashItem(sendingItem, progress => { if (!formReleased) setUploadProgress(progress); }, () => setCashPhotoUploaded(true), false, savedLocally, releaseSavedForm, true);
      if (cashOutboxResponseAcknowledges(result, outboxItem)) {
        await removeEmployeeCashOutboxItem(outboxItem.id);
        savedLocally = false;
      }
      await refreshCashOutboxCount();
      if (!formReleased) setCashOperationDraft({ direction: null, amount: '', comment: '', idempotencyKey: '' });
      void syncCurrentWorkdayState(true).catch(() => {});
      if (!formReleased) setMessage(result.message ?? `Зафиксировано: ${formatCashOperationAmount(result.operation.amount)} ${cashOperationDirectionLabel(result.operation.direction)}`);
    } catch (reason) {
      if (formReleased) { await refreshCashOutboxCount(); setCashOutboxError('Сумма сохранена. Фото догрузится при восстановлении связи.'); void syncCurrentWorkdayState(true).catch(() => {}); return; }
      if ((reason instanceof EmployeeApiError || reason instanceof CashTransferError) && cashDuplicateResult(reason.payload, outboxItem)) {
        setError('');
        await refreshCashOutboxCount();
        return;
      }
      if (savedLocally) {
        setCashOperationDraft({ direction: null, amount: '', comment: '', idempotencyKey: '' });
        setMessage('Инкассация сохранена на телефоне. Не вводите её повторно.');
        setCashOutboxError(reason instanceof Error ? reason.message : 'Портал не подтвердил сохранение операции.');
        await refreshCashOutboxCount();
      } else {
        setCashOperationDraft({ direction: null, amount: '', comment: '', idempotencyKey: '' });
        setMessage('Исходный снимок остался в открытом приложении.');
        setCashOutboxError('Фото ещё не сохранено. Повторим отправку без новой съёмки.');
        await refreshCashOutboxCount();
      }
    } finally {
      cashTransferInFlightRef.current = false;
      if (!formReleased) { setUploadProgress(null); setIsSaving(false); }
      // The photo worker has a separate lifecycle from the short intent POST.
      // Starting it here never resubmits an accepted financial operation.
      void flushCashOutbox();
    }
  }

  async function resolveCashDuplicate(sameTransfer: boolean) {
    const item = cashDuplicateItem;
    if (!item?.duplicateOf || cashTransferInFlightRef.current) return;
    cashTransferInFlightRef.current = true;
    setIsSaving(true);
    setCashPhotoUploaded(false);
    setError('');
    let formReleased = false;
    const releaseSavedForm = () => {
      if (formReleased) return;
      formReleased = true;
      setCashDuplicateItem(null);
      resetCashOperationDraft(false,'closed');
      setUploadProgress(null);
      setIsSaving(false);
      setMessage('Инкассация сохранена.');
      if (item.protocol !== 2) void removeEmployeeCashOutboxItem(item.id).then(refreshCashOutboxCount).catch(() => {});
    };
    try {
      let photoConfirmed = false;
      if (!sameTransfer) {
        const distinct = { ...item, duplicateOf: undefined, distinctFromOperationId: item.duplicateOf.id };
        try { await saveEmployeeCashOutboxItem(distinct); } catch { /* Original file is retained for the same-key send. */ }
        const result = await uploadCashItem(distinct, progress => { if (!formReleased) setUploadProgress(progress); }, () => setCashPhotoUploaded(true), false, true, releaseSavedForm, true);
        photoConfirmed = cashOutboxResponseAcknowledges(result, distinct);
      }
      if (sameTransfer || photoConfirmed) await removeEmployeeCashOutboxItem(item.id);
      if (sameTransfer) {
        try { sendEmployeeActivity({ kind: 'operation', context: { action: 'cash_send', stage: 'duplicate_cleared', attemptId: createIdempotencyKey(), ref: item.id, duplicateOfOperationId: item.duplicateOf.id } }); } catch { /* Audit does not change the financial result. */ }
      }
      if (!formReleased) {
        setCashDuplicateItem(null);
        resetCashOperationDraft(false,'closed');
      }
      await refreshCashOutboxCount();
      void syncCurrentWorkdayState(true).catch(() => {});
      if (!formReleased) setMessage(sameTransfer ? 'Повтор не создан. Инкассация уже сохранена.' : 'Новая инкассация сохранена.');
    } catch (reason) {
      if (formReleased) { void syncCurrentWorkdayState(true).catch(() => {}); return; }
      setError(reason instanceof Error ? reason.message : 'Не удалось подтвердить результат. Запись сохранена на телефоне.');
      await refreshCashOutboxCount();
    } finally { cashTransferInFlightRef.current = false; if (!formReleased) { setIsSaving(false); setUploadProgress(null); } void flushCashOutbox(); }
  }

  async function saveHandoverDraft(task: ShiftControlTask, draft = handoverDraft, confirmationMethod?:'photo'|'not_printed') {
    if (preview) { setHandoverSavedDraft(draft); return { ...task, handoverData: null }; }
    const formData = new FormData();
    formData.append('intent', 'draft');
    if(confirmationMethod)formData.append('kkmCloseConfirmation',confirmationMethod);
    ([
      'personalStatementPhoto',
      'terminalReceiptsPhoto',
      'tbankReceiptsPhoto',
      'tbankTerminalReportPhoto',
      'zReportPhoto',
      'encashmentDocumentPhoto',
    ] as HandoverPhotoKey[]).forEach((key) => {
      const file = draft[key];
      if (isHandoverFile(file)) formData.append(key, file);
    });
    formData.append('externalCashIds', handoverExternalCashIds);
    formData.append('personalCashBalance', draft.personalCashBalance);
    formData.append('reserveCashBalance', draft.reserveCashBalance);
    formData.append('discrepancyType', draft.discrepancyType);
    formData.append('discrepancyAmount', draft.discrepancyAmount);
    formData.append('terminalHadOperations', draft.terminalHadOperations ? String(draft.terminalHadOperations === 'yes') : '');
    formData.append('terminalReconciliation', draft.terminalReconciliation);
    formData.append('terminalComment', draft.terminalComment);
    formData.append('hasTbankCredit', draft.hasTbankCredit ? String(draft.hasTbankCredit === 'yes') : '');
    formData.append('tbankTerminalTotal', draft.tbankTerminalTotal);
    formData.append('encashmentAmount', draft.encashmentAmount);
    formData.append('encashmentDirection', draft.encashmentDirection);
    formData.append('comment', draft.comment);

    const result = await submitFormData<{ task: ShiftControlTask }>(
      '/api/employee/shift-control/tasks/' + task.id,
      'PATCH',
      formData,
      'Не удалось сохранить шаг',
      setUploadProgress,
    );
    setShiftControlState((current) => ({
      ...current,
      tasks: current.tasks.map((item) => (item.id === result.task.id ? result.task : item)),
    }));
    setHandoverSavedDraft(isRecord(result.task.handoverData) ? draftFromHandoverData(result.task.handoverData) : draft);
    return result.task as ShiftControlTask;
  }

  function shiftControlPhotoMessage(tasks: ShiftControlTask[], completedTaskId: number) {
    const pendingTasks = tasks.filter((task) => task.status !== 'done' && task.id !== completedTaskId);
    if (earlyFinishDeviation && pendingTasks.length) return 'Фото прикреплено. Перейдите к следующему шагу.';
    const nextActionable = pendingTasks.find((task) => task.plannedTimeMinutes === null || task.plannedTimeMinutes === undefined || getMoscowMinutes(new Date()) >= task.plannedTimeMinutes);
    if (nextActionable) return 'Фото прикреплено';

    const nextTask = pendingTasks[0];
    if (nextTask?.plannedTimeMinutes !== null && nextTask?.plannedTimeMinutes !== undefined) {
      return `Фото прикреплено. Следующая проверка в ${plannedTimeLabel(nextTask.plannedTimeMinutes)}.`;
    }
    return 'Фото прикреплено';
  }

  async function completeOpeningPhotoTask(task: ShiftControlTask, file: File) {
    workflowEvent('task_photo','submit_clicked',task.id);
    if (preview) { preview.blocked(); return; }
    setError('');
    setIsSaving(true);
    try {
      const formData = new FormData();
      formData.append('openingReportPhoto', file);
      const result = await uploadFormData<{ task: ShiftControlTask }>(
        `/api/employee/shift-control/tasks/${task.id}`,
        'PATCH',
        formData,
        'Не удалось обновить задачу',
        setUploadProgress,
      );

      const nextTasks = shiftControlState.tasks.map((item) => (item.id === result.task.id ? result.task : item));
      setShiftControlState((current) => ({
        ...current,
        tasks: current.tasks.map((item) => (item.id === result.task.id ? result.task : item)),
      }));
      setOpenShiftTaskId(null);
      setOpeningPhotoTaskId(null);
      setOpeningPhotoFile(null);
      setEditingShiftTaskId(null);
      setShiftTaskDrafts((current) => ({
        ...current,
        [result.task.id]: emptyShiftTaskDraft(result.task),
      }));
      await syncCurrentWorkdayState(true);
      setMessage(shiftControlPhotoMessage(nextTasks, result.task.id));
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Не удалось обновить задачу';
      workflowEvent('task_photo','error_shown',task.id);
      if (openShiftTaskId === task.id) {
        setShiftTaskErrors((current) => ({ ...current, [task.id]: { form: message } }));
      } else {
        setError(message);
      }
    } finally {
      setUploadProgress(null);
      setIsSaving(false);
    }
  }

  async function completeShiftControlTask(task: ShiftControlTask, draftOverride?: ShiftTaskDraft) {
    workflowEvent('task_save','submit_clicked',task.id);
    if (preview && task.category === 'handover') { startHandoverWizard(task); return; }
    if (preview) { preview.blocked(); return; }
    const draft = draftOverride ?? shiftTaskDrafts[task.id] ?? emptyShiftTaskDraft(task);
    const localErrors: Record<string, string> = {};
    const payload: {
      status: 'done';
      numericValue?: string;
      integerValue?: string;
      booleanValue?: boolean;
      comment?: string;
      textValue?: string;
    } = { status: 'done' };

    if (task.category === 'cash') {
      const amountError = cashRecountInputError(parseMoneyInput(draft.numericValue));
      if (amountError) localErrors.numericValue = amountError;
      payload.numericValue = draft.numericValue;
      payload.comment = draft.comment;
    } else if (task.category === 'acquiring') {
      const acquiringCheckStatus = readIntegerFromDraft(draft.integerValue);
      if (acquiringCheckStatus === null || ![0, 1, 2].includes(acquiringCheckStatus)) localErrors.integerValue = 'Ответьте на вопросы проверки терминала';
      if ((acquiringCheckStatus === 1 || acquiringCheckStatus === 2) && !draft.terminalReceiptsPhoto && !hasTaskPhoto(task, 'terminalReceipts')) {
        localErrors.form = 'Сфотографируйте новые чеки терминала';
      }
      if (acquiringCheckStatus === 2 && !draft.comment.trim()) localErrors.comment = 'Опишите расхождение по операциям терминала';
      payload.integerValue = draft.integerValue;
      payload.booleanValue = acquiringCheckStatus !== 2;
      payload.numericValue = '0';
      payload.comment = acquiringCheckStatus === 0 ? '' : draft.comment;
    } else if (task.category === 'credit') {
      const creditCheckStatus = readIntegerFromDraft(draft.integerValue);
      if (creditCheckStatus === null || ![0, 1, 2].includes(creditCheckStatus)) localErrors.integerValue = 'Выберите результат сверки';
      if (creditCheckStatus === 2 && !draft.comment.trim()) localErrors.comment = 'Опишите проблему по операциям Т-Банка';
      payload.integerValue = draft.integerValue;
      payload.booleanValue = creditCheckStatus !== 2;
      payload.comment = creditCheckStatus === 0 ? '' : draft.comment;
    } else if (task.category === 'opening') {
      if (!openingPhotoFile) {
        setError('Сделайте фото чека открытия смены');
        return;
      }
    } else if (task.category === 'handover') {
      startHandoverWizard(task);
      return;
    } else {
      payload.comment = draft.comment;
      payload.textValue = draft.comment;
    }

    if (Object.keys(localErrors).length > 0) {
      workflowEvent('task_save','validation',task.id);
      setShiftTaskErrors((current) => ({ ...current, [task.id]: localErrors }));
      return;
    }

    setError('');
    setIsSaving(true);
    try {
      const requestBody =
        task.category === 'opening'
          ? (() => {
              const formData = new FormData();
              formData.append('openingReportPhoto', openingPhotoFile as File);
              return formData;
            })()
          : task.category === 'acquiring'
            ? (() => {
                const formData = new FormData();
                formData.append('integerValue', payload.integerValue ?? '');
                formData.append('comment', payload.comment ?? '');
                if (draft.terminalReceiptsPhoto) formData.append('terminalReceiptsPhoto', draft.terminalReceiptsPhoto);
                return formData;
              })()
          : JSON.stringify(payload);
      const result = requestBody instanceof FormData
        ? await uploadFormData<{ task: ShiftControlTask; cashRecountUnverified?: boolean }>(
            `/api/employee/shift-control/tasks/${task.id}`,
            'PATCH',
            requestBody,
            'Не удалось обновить задачу',
            setUploadProgress,
          )
        : await (async () => {
            const response = await request(`/api/employee/shift-control/tasks/${task.id}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: requestBody,
            });
            const responsePayload = await response.json();
            if (!response.ok) throw new Error(responsePayload.error || 'Не удалось обновить задачу');
            return responsePayload as { task: ShiftControlTask; cashRecountUnverified?: boolean };
          })();

      if (!result) return;
      workflowEvent('task_save','response_received',task.id);
      checklistSaveSucceededRef.current = true;
      setShiftControlState((current) => ({
        ...current,
        tasks: current.tasks.map((task) => (task.id === result.task.id ? result.task : task)),
      }));
      setOpenShiftTaskId(null);
      setOpeningPhotoTaskId(null);
      setOpeningPhotoFile(null);
      setEditingShiftTaskId(null);
      setShiftTaskErrors((current) => ({ ...current, [result.task.id]: {} }));
      setShiftTaskDrafts((current) => ({
        ...current,
        [result.task.id]: emptyShiftTaskDraft(result.task),
      }));
      await syncCurrentWorkdayState(true);
      if (task.category === 'cash' && result.cashRecountUnverified) setMessage('Пересчёт сохранён. Сверить с 1С не удалось.');
    } catch (reason) {
      workflowEvent('task_save','error_shown',task.id);
      setAuditedError(reason instanceof Error ? reason.message : 'Не удалось обновить задачу');
    } finally {
      setUploadProgress(null);
      setIsSaving(false);
    }
  }

  function canActOnShiftTask(task: ShiftControlTask) {
    if (task.status === 'done') return editingShiftTaskId === task.id;
    if (preview) return true;
    if (earlyFinishDeviation) return task.id === pendingShiftControlTasks[0]?.id;
    return task.plannedTimeMinutes === null || task.plannedTimeMinutes === undefined || getMoscowMinutes(displayNow) >= task.plannedTimeMinutes;
  }

  function renderShiftTaskAnswer(task: ShiftControlTask, compact = false) {
    if (task.status !== 'done') return null;

    const completedAt = formatTaskCompletedAt(task.completedAt);
    const money = formatShiftMoney(task.numericValue);

    if (compact) {
      const parts: string[] = [];
      if (task.category === 'cash') {
        if (money) parts.push(`факт наличных: ${money} ₽`);
      } else if (task.category === 'acquiring') {
        parts.push(acquiringResultLabel(task.integerValue, task.numericValue));
        if (task.category === 'acquiring' && task.comment) parts.push(task.comment);
      } else if (task.category === 'credit') {
        parts.push(creditResultLabel(task.integerValue));
        if (task.comment) parts.push(task.comment);
      } else if (task.comment) {
        parts.push(task.comment);
      }
      if (completedAt) parts.push(`выполнено ${completedAt}`);

      return (
        <div className='mt-1 grid gap-1.5'>
          <p className='text-xs font-bold leading-snug text-slate-500'>{parts.join(' · ')}</p>
          {activeWorkDay && task.category !== 'handover' && task.category !== 'closing' && (
            <button type='button' className='w-fit text-xs font-extrabold text-primary underline-offset-2 hover:underline' onClick={() => editCompletedShiftTask(task)}>
              {task.category === 'cash' ? 'Исправить ввод' : 'Исправить ответ'}
            </button>
          )}
        </div>
      );
    }

    return (
      <div className='mt-2 rounded-lg bg-green-50 px-2.5 py-2 text-xs font-bold leading-snug text-green-900 ring-1 ring-green-100'>
        {task.category === 'cash' && money && (
          <div className='grid gap-1'>
            <p>Фактически: {money} ₽</p>
            {task.comment && <p className='text-green-800/80'>Комментарий: {task.comment}</p>}
          </div>
        )}
        {task.category === 'acquiring' && (
          <div className='grid gap-0.5'>
            <p>{acquiringResultLabel(task.integerValue, task.numericValue)}</p>
            {task.comment && <p className='text-green-800/80'>Комментарий: {task.comment}</p>}
          </div>
        )}
        {task.category === 'credit' && (
          <div className='grid gap-0.5'>
            <p>{creditResultLabel(task.integerValue)}</p>
            {task.comment && <p className='text-green-800/80'>Комментарий: {task.comment}</p>}
          </div>
        )}
        {task.category !== 'cash' && task.category !== 'acquiring' && task.category !== 'credit' && task.comment && (
          <p>Комментарий: {task.comment}</p>
        )}
        {completedAt && <p className='mt-1 text-green-800/70'>Выполнено: {completedAt}</p>}
        {activeWorkDay && task.category !== 'handover' && task.category !== 'closing' && (
          <button type='button' className='mt-1 text-xs font-extrabold text-primary underline-offset-2 hover:underline' onClick={() => editCompletedShiftTask(task)}>
            {task.category === 'cash' ? 'Исправить ввод' : 'Исправить ответ'}
          </button>
        )}
      </div>
    );
  }

  function renderShiftTaskAction(task: ShiftControlTask, compact = false, inSheet = false) {
    if (retailCashMode && task.category === 'handover' && workDay) {
      return <RetailCashHandoverCard workDayId={workDay.id} taskId={task.id} beforeOpen={checkBeforeCashCount} completed={false} early={getMoscowMinutes(displayNow)<ATTENDANCE_END_MINUTES} request={request} onFinished={()=>void syncCurrentWorkdayState(true)} renderHandle={(close,busy)=><BottomSheetDragHandle onDismiss={close} disabled={busy} />} />;
    }
    const isEditing = editingShiftTaskId === task.id;
    if (task.status === 'done' && !isEditing) return renderShiftTaskAnswer(task);
    if (!canActOnShiftTask(task)) return null;

    const draft = shiftTaskDrafts[task.id] ?? emptyShiftTaskDraft(task);
    const isOpen = openShiftTaskId === task.id;
    const isCash = task.category === 'cash';
    const isAcquiring = task.category === 'acquiring';
    const isCredit = task.category === 'credit';
    const isOpening = task.category === 'opening';
    const simpleLabel = task.category === 'handover'
      ? cashEncashmentExceptionRequestState?.status === 'pending' ? 'Вернуться к инкассации' : isRecord(task.handoverData) && task.handoverData.draft === true ? 'Продолжить сдачу смены' : 'Начать сдачу смены'
      : 'Подтвердить';
    const errors = shiftTaskErrors[task.id] ?? {};
    const showTerminalReconciliation = isAcquiring && draft.integerValue !== '' && draft.integerValue !== '0';
    const showTerminalPhoto = isAcquiring && ['1', '2'].includes(draft.integerValue);
    const photoCompletesTaskAutomatically = showTerminalPhoto && !hasTaskPhoto(task, 'terminalReceipts');
    const previousTerminalTask = isAcquiring
      ? shiftControlState.tasks
          .filter((item) => item.category === 'acquiring' && item.status === 'done' && item.id !== task.id && item.completedAt)
          .sort((left, right) => new Date(right.completedAt as string | Date).getTime() - new Date(left.completedAt as string | Date).getTime())[0]
      : null;
    const previousTerminalTime = terminalBoundaryTime(previousTerminalTask?.completedAt);
    const terminalPhotoHint = previousTerminalTime
      ? `Сфотографируйте чеки после ${previousTerminalTime}.`
      : previousTerminalTask
        ? 'Сфотографируйте чеки после предыдущей проверки.'
      : 'Сфотографируйте чеки с начала смены.';

    if (isOpening) {
      return (
        <div className='mt-2 grid gap-2'>
          <p className={cn('font-semibold leading-snug text-slate-500', compact ? 'text-sm' : 'text-xs')}>
            Откройте смену на кассе и сфотографируйте распечатанный чек.
          </p>
          <label className={cn('employee-material-primary-action flex w-full cursor-pointer items-center justify-center rounded-xl bg-[#111821] px-3 font-extrabold text-white shadow-sm', compact ? 'min-h-12 text-base' : 'min-h-8 text-xs')}>
            {isSaving && openingPhotoTaskId === task.id ? photoSavingLabel(uploadProgress) : isEditing ? 'Заменить фото' : 'Сделать фото'}
            <input
              type='file'
              accept='image/*'
              capture='environment'
              className='sr-only'
              disabled={isSaving}
              onChange={(event) => {
                const file = event.target.files?.[0] ?? null;
                event.currentTarget.value = '';
                if (!file) return;
                setOpeningPhotoTaskId(task.id);
                setOpeningPhotoFile(file);
                completeOpeningPhotoTask(task, file);
              }}
            />
          </label>
        </div>
      );
    }

    if (!isCash && !isAcquiring && !isCredit) {
      return (
        <Button
          className={cn('employee-material-primary-action mt-2 w-full font-extrabold', compact ? 'h-12 rounded-xl text-base' : 'h-8 text-xs')}
          onClick={() => completeShiftControlTask(task)}
          disabled={isSaving}
        >
          {simpleLabel}
        </Button>
      );
    }

    if (!isOpen) {
      return (
        <Button
          className={cn(compact ? 'employee-material-green-action' : 'employee-material-secondary-action', 'mt-2 w-full font-extrabold', compact ? 'h-12 rounded-xl text-base' : 'h-8 text-xs')}
          onClick={() => openShiftTaskForm(task)}
          disabled={isSaving}
        >
          {isCredit ? 'Сверить' : isAcquiring ? 'Сверить терминал' : 'Ввести факт'}
        </Button>
      );
    }

    if (!inSheet) return null;

    return (
      <div className='employee-material-subcard employee-material-task-form mt-2 grid gap-2 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200/80'>
        {isCash && (
          <div className='grid gap-2'>
            <label className='grid gap-1 text-xs font-extrabold text-slate-700'>
              {inSheet ? 'Фактический остаток, ₽' : 'Наличные в кассе'}
              {!inSheet && <span className='text-xs font-semibold leading-snug text-slate-500'>
                Пересчитайте деньги и внесите фактическую сумму.
              </span>}
              <input
                type='number'
                inputMode='decimal'
                min='0'
                step='0.01'
                value={draft.numericValue}
                onChange={(event) => updateShiftTaskDraft(task.id, { numericValue: event.target.value })}
                className='h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold outline-none focus:border-primary focus:ring-2 focus:ring-primary/20'
                placeholder='0'
              />
              {employeeExpenseHint(expenseSnapshot) && <span className='text-xs font-normal leading-relaxed text-slate-600'>{employeeExpenseHint(expenseSnapshot)}</span>}
              {errors.numericValue && <span className='text-xs font-bold text-amber-700'>{errors.numericValue}</span>}
            </label>
          </div>
        )}

        {isAcquiring && (
          <>
            <div className='grid gap-2'>
              <p className='text-xs font-extrabold text-slate-700'>Операции терминала</p>
              <p className='text-xs font-semibold leading-snug text-slate-500'>
                {previousTerminalTask ? 'Были новые операции после предыдущей проверки?' : 'Были операции по терминалу с начала смены?'}
              </p>
              <div className='grid grid-cols-2 gap-2'>
                <Button
                  type='button'
                  className={cn('h-9 px-2 text-xs shadow-none', draft.integerValue === '0' ? '' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100')}
                  onClick={() => updateShiftTaskDraft(task.id, { integerValue: '0', numericValue: '0', booleanValue: true, comment: '', terminalReceiptsPhoto: null })}
                >
                  Нет
                </Button>
                <Button
                  type='button'
                  className={cn('h-9 px-2 text-xs shadow-none', draft.integerValue !== '' && draft.integerValue !== '0' ? '' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100')}
                  onClick={() => updateShiftTaskDraft(task.id, { integerValue: 'yes', numericValue: '0', booleanValue: true, comment: '' })}
                >
                  Да
                </Button>
              </div>
              {errors.integerValue && <span className='text-xs font-bold text-amber-700'>{errors.integerValue}</span>}
            </div>

            {showTerminalReconciliation && (
              <div className='grid gap-2'>
                <p className='text-xs font-extrabold text-slate-700'>Сверка терминала с 1С выполнена?</p>
                <div className='grid grid-cols-2 gap-2'>
                  <Button
                    type='button'
                    className={cn('h-9 px-2 text-xs shadow-none', draft.integerValue === '1' ? '' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100')}
                    onClick={() => updateShiftTaskDraft(task.id, { integerValue: '1', booleanValue: true, comment: '' })}
                  >
                    Всё совпадает
                  </Button>
                  <Button
                    type='button'
                    className={cn('h-9 px-2 text-xs shadow-none', draft.integerValue === '2' ? 'bg-amber-600 hover:bg-amber-700' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100')}
                    onClick={() => updateShiftTaskDraft(task.id, { integerValue: '2', booleanValue: false })}
                  >
                    Есть расхождение
                  </Button>
                </div>
              </div>
            )}

            {draft.integerValue === '2' && (
              <label className='grid gap-1 text-xs font-extrabold text-slate-700'>
                Комментарий
                <textarea
                  value={draft.comment}
                  onChange={(event) => updateShiftTaskDraft(task.id, { comment: event.target.value })}
                  className='min-h-14 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold outline-none focus:border-primary focus:ring-2 focus:ring-primary/20'
                placeholder='Что не совпадает?'
                />
                {errors.comment && <span className='text-xs font-bold text-amber-700'>{errors.comment}</span>}
              </label>
            )}

            {showTerminalPhoto && (
              <label className='grid gap-2 text-xs font-extrabold text-slate-700'>
                Чеки терминала
                <span className='text-xs font-semibold leading-snug text-slate-500'>{terminalPhotoHint}</span>
                <span className={cn(
                  'flex min-h-10 items-center justify-center rounded-lg px-3 text-xs font-extrabold',
                  draft.integerValue === '2' && !draft.comment.trim()
                    ? 'cursor-not-allowed bg-slate-200 text-slate-400'
                    : 'cursor-pointer bg-[#111821] text-white',
                )}>
                  {isSaving
                    ? 'Сохраняем фото...'
                    : draft.terminalReceiptsPhoto
                      ? 'Новое фото выбрано'
                      : hasTaskPhoto(task, 'terminalReceipts')
                        ? 'Заменить фото'
                        : 'Сделать фото'}
                </span>
                {!draft.terminalReceiptsPhoto && hasTaskPhoto(task, 'terminalReceipts') && (
                  <span className='text-xs font-semibold text-green-700'>Текущее фото сохранено</span>
                )}
                {draft.integerValue === '2' && !draft.comment.trim() && (
                  <span className='text-xs font-semibold text-amber-700'>Сначала опишите расхождение</span>
                )}
                <input
                  type='file'
                  accept='image/*'
                  capture='environment'
                  className='sr-only'
                  disabled={isSaving || (draft.integerValue === '2' && !draft.comment.trim())}
                  onChange={(event) => {
                    const file = event.target.files?.[0] ?? null;
                    event.currentTarget.value = '';
                    if (!file) return;
                    const nextDraft = { ...draft, terminalReceiptsPhoto: file };
                    updateShiftTaskDraft(task.id, { terminalReceiptsPhoto: file });
                    completeShiftControlTask(task, nextDraft);
                  }}
                />
              </label>
            )}
          </>
        )}

        {isCredit && (
          <>
            <div className='grid gap-2'>
              <p className='text-xs font-extrabold text-slate-700'>Операции Т-Банка</p>
              <p className='text-xs font-semibold leading-snug text-slate-500'>
                Проверьте, что операции оформлены в 1С.
              </p>
              <div className='grid grid-cols-1 gap-2 sm:grid-cols-3'>
                <Button
                  type='button'
                  className={cn('h-9 px-2 text-xs shadow-none', draft.integerValue === '0' ? '' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100')}
                  onClick={() => updateShiftTaskDraft(task.id, { integerValue: '0', booleanValue: true, comment: '' })}
                >
                  Операций не было
                </Button>
                <Button
                  type='button'
                  className={cn('h-9 px-2 text-xs shadow-none', draft.integerValue === '1' ? '' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100')}
                  onClick={() => updateShiftTaskDraft(task.id, { integerValue: '1', booleanValue: true, comment: '' })}
                >
                  Проверка выполнена
                </Button>
                <Button
                  type='button'
                  className={cn('h-9 px-2 text-xs shadow-none', draft.integerValue === '2' ? 'bg-amber-600 hover:bg-amber-700' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100')}
                  onClick={() => updateShiftTaskDraft(task.id, { integerValue: '2', booleanValue: false })}
                >
                  Есть проблема
                </Button>
              </div>
              {errors.integerValue && <span className='text-xs font-bold text-amber-700'>{errors.integerValue}</span>}
            </div>
            <label className='grid gap-1 text-xs font-extrabold text-slate-700'>
              Комментарий {draft.integerValue === '2' ? '(обязательно)' : '(если нужно)'}
              <textarea
                value={draft.comment}
                onChange={(event) => updateShiftTaskDraft(task.id, { comment: event.target.value })}
                className='min-h-14 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold outline-none focus:border-primary focus:ring-2 focus:ring-primary/20'
                placeholder={draft.integerValue === '2' ? 'Что именно не получилось?' : 'Необязательно'}
              />
              {errors.comment && <span className='text-xs font-bold text-amber-700'>{errors.comment}</span>}
            </label>
          </>
        )}

        {errors.form && <p className='rounded-lg bg-amber-50 px-2.5 py-2 text-xs font-bold text-amber-800 ring-1 ring-amber-200'>{errors.form}</p>}

        <div className={cn('grid gap-2', photoCompletesTaskAutomatically ? 'grid-cols-1' : 'grid-cols-2')}>
          <Button
            type='button'
            className='employee-material-secondary-action min-h-11 text-sm font-extrabold'
            onClick={closeShiftTaskSheet}
            disabled={isSaving}
          >
            {inSheet ? 'Отмена' : 'Назад'}
          </Button>
          {!photoCompletesTaskAutomatically && (
            <Button type='button' className='employee-material-primary-action min-h-11 whitespace-nowrap px-2 text-sm font-extrabold' onClick={() => completeShiftControlTask(task)} disabled={isSaving} aria-label={isEditing ? 'Сохранить исправление' : 'Сохранить результат'}>
              Сохранить
            </Button>
          )}
        </div>
      </div>
    );
  }

  function getHandoverStepError(step = handoverSteps[handoverStep], draft = handoverDraft) {
    const draftCashBalance = parseMoneyInput(draft.personalCashBalance);
    const draftReserveCashBalance = parseMoneyInput(draft.reserveCashBalance);

    if (step === 'personalCashBalance' && draftCashBalance === null) return 'Укажите остаток наличных в моей кассе';
    if (step === 'reserveCashBalance' && draftReserveCashBalance === null) return 'Укажите остаток наличных в резерве';
    if (step === 'discrepancy') {
      if (!draft.comment.trim()) return 'Добавьте комментарий к расхождению';
    }
    if (step === 'terminalQuestion' && !draft.terminalHadOperations) return 'Укажите, были ли новые операции терминала';
    if (step === 'terminalReconciliation') {
      if (!draft.terminalReconciliation) return 'Укажите результат сверки терминала с 1С';
      if (draft.terminalReconciliation === 'discrepancy' && !draft.terminalComment.trim()) return 'Опишите расхождение по операциям терминала';
    }
    if (step === 'terminalReceipts' && !hasHandoverPhoto(draft.terminalReceiptsPhoto)) return 'Сфотографируйте новые чеки терминала';
    if (step === 'tbankQuestion' && !draft.hasTbankCredit) return 'Укажите, были ли операции через терминал Т-Банка';
    if (step === 'tbankReceipts' && !hasHandoverPhoto(draft.tbankReceiptsPhoto)) return 'Сделайте фото чеков Т-Банка за смену';
    if (step === 'tbankTerminal') {
      if (!hasHandoverPhoto(draft.tbankTerminalReportPhoto)) return 'Сделайте фото сверки итогов Т-Банка';
      if (parseMoneyInput(draft.tbankTerminalTotal) === null) return 'Укажите сумму по сверке итогов Т-Банка';
    }
    if (step === 'zReportPhoto' && !hasHandoverPhoto(draft.zReportPhoto)) return 'Сделайте фото чека закрытия смены';
    if (step === 'encashment') {
      if (cashEncashmentExceptionRequestState?.status === 'approved') return '';
      if (parseMoneyInput(draft.encashmentAmount) === null) return 'Укажите сумму инкассации';
      if (user.department === 'retail' && !draft.encashmentDirection) return 'Выберите направление инкассации';
      if (!hasHandoverPhoto(draft.encashmentDocumentPhoto)) return user.department === 'retail'
        ? 'Сфотографируйте деньги перед помещением в резерв или депозитный сейф.'
        : 'Сфотографируйте деньги перед помещением в депозитный сейф.';
    }
    return '';
  }

  async function submitHandover(task: ShiftControlTask, draft = handoverDraft, steps = buildHandoverSteps(draft), confirmationMethod?: 'photo' | 'not_printed') {
    if (preview) { preview.blocked(); return; }
    const closingWorkDayId=shiftControlState.run?.workDayEntryId ?? closingWorkDay?.id;
    for (const step of steps) {
      const stepError = getHandoverStepError(step, draft);
      if (stepError) {
        setActiveHandoverTaskId(task.id); setCloseResolutionOpen(false);
        setHandoverAttemptedStep(step);
        setHandoverStep(Math.max(0, steps.indexOf(step)));
        return;
      }
    }

    // Separate audit attempt from financial idempotency and from automatic retries.
    let auditAttempt: string | undefined;
    let auditWaitStarted: number | null = null;
    try { auditAttempt = crypto.randomUUID(); } catch { /* Optional telemetry. */ }
    handoverAuditAttempt.current = auditAttempt;
    if (auditAttempt) sendEmployeeActivity({ kind: 'handover', context: { taskId: task.id, attemptId: auditAttempt, stage: 'submit' } });
    const formData = new FormData();
    if (auditAttempt) formData.append('activityAttempt', auditAttempt);
    if (confirmationMethod) formData.append('kkmCloseConfirmation', confirmationMethod);
    ([
      'personalStatementPhoto',
      'terminalReceiptsPhoto',
      'tbankReceiptsPhoto',
      'tbankTerminalReportPhoto',
      'zReportPhoto',
      'encashmentDocumentPhoto',
    ] as HandoverPhotoKey[]).forEach((key) => {
      const file = draft[key];
      if (isHandoverFile(file)) formData.append(key, file);
    });
    formData.append('externalCashIds', handoverExternalCashIds);
    formData.append('personalCashBalance', draft.personalCashBalance);
    formData.append('reserveCashBalance', draft.reserveCashBalance);
    formData.append('discrepancyType', draft.discrepancyType);
    formData.append('discrepancyAmount', draft.discrepancyAmount);
    formData.append('terminalHadOperations', draft.terminalHadOperations ? String(draft.terminalHadOperations === 'yes') : '');
    formData.append('terminalReconciliation', draft.terminalReconciliation);
    formData.append('terminalComment', draft.terminalComment);
    formData.append('hasTbankCredit', draft.hasTbankCredit ? String(draft.hasTbankCredit === 'yes') : '');
    formData.append('tbankTerminalTotal', draft.tbankTerminalTotal);
    formData.append('encashmentAmount', draft.encashmentAmount);
    formData.append('encashmentDirection', draft.encashmentDirection);
    formData.append('comment', draft.comment);

    setError('');
    setHandoverSaveError('');
    setIsHandoverKkmCheckPending(false);
    setIsSaving(true);
    try {
      let result: {
        task: ShiftControlTask;
        tasks?: ShiftControlTask[];
        run?: ShiftControlRun | null;
        workDay?: WorkDayEntry;
        message?: string;
      } | null = null;
      while (!result) {
        try {
          result = await submitFormData<{
            task: ShiftControlTask;
            tasks?: ShiftControlTask[];
            run?: ShiftControlRun | null;
            workDay?: WorkDayEntry;
            message?: string;
          }>(
            '/api/employee/shift-control/tasks/' + task.id,
            'PATCH',
            formData,
            'Не удалось сдать смену',
          );
        } catch (reason) {
          if (reason instanceof EmployeeApiError && reason.code === 'KKM_SHIFT_CHECK_PENDING') {
            if (auditWaitStarted === null) auditWaitStarted = Date.now();
            setIsHandoverKkmCheckPending(true);
            await new Promise((resolve) => window.setTimeout(resolve, 15_000));
            continue;
          }
          throw reason;
        }
      }

      setIsHandoverKkmCheckPending(false);
      setShiftControlState((current) => ({
        run: result.run ?? current.run,
        tasks: result.tasks ?? current.tasks.map((item) => (item.id === result.task.id ? result.task : item)),
      }));
      kkmPhotoRetry.current=null;kkmCompletionErrorRef.current=null;
      if (result.workDay && result.workDay.date<today) {
        await syncCurrentWorkdayState(true);setActiveHandoverTaskId(null);setCloseResolutionOpen(false);setMessage('Смена за '+formatDateLabel(result.workDay.date)+' завершена');return;
      }
      if (result.workDay) {
        setWorkDay(result.workDay);
        setUnfinished(null);
      }
      // On iOS/PWA a partial state update after handover could leave the
      // completion banner fresh while "Детали смены" still showed the old day.
      // A full refresh uses the authoritative completed workday snapshot.
      window.location.reload();
      return;
    } catch (reason) {
      // A lost response does not mean the server failed to finish the shift.
      // Re-read its state before offering another submission.
      const snapshot = await syncCurrentWorkdayState(true,closingWorkDayId);
      const checked=snapshot?.checkedWorkDay ?? (snapshot?.workDay?.id===closingWorkDayId?snapshot?.workDay:null);
      if (checked?.id===closingWorkDayId && (checked?.status === 'completed' || checked?.endedAt)) {
        kkmPhotoRetry.current=null;kkmCompletionErrorRef.current=null;setError('');
        setActiveHandoverTaskId(null);
        setHandoverSaveError('');
        setMessage('Рабочий день завершён');
        return;
      }
      if (reason instanceof EmployeeApiError && reason.code === 'KKM_CLOSE_PHOTO_REQUIRED') {
        setActiveHandoverTaskId(null); setHandoverSaveError(''); setCloseResolutionPath('photo'); setCloseResolutionOpen(true);
      } else if (reason instanceof EmployeeApiError && reason.code === 'OPEN_REQUIRED_ISSUES') {
        setCloseBlocked(true);
        const nextIssues = isRecord(reason.payload) && Array.isArray(reason.payload.issues)
          ? reason.payload.issues as RequiredWorkdayIssue[]
          : requiredIssuesState;
        setRequiredIssuesState(nextIssues);
        setActiveHandoverTaskId(null);
        setHandoverSaveError('');
        if (!nextIssues.some((issue) => issue.ruleKey === 'kkm_shift_not_closed')) { setCloseResolutionOpen(false); setCloseBlockedSheetOpen(true); }
      } else {
        if (confirmationMethod) {kkmCompletionErrorRef.current=closingWorkDayId??null;setError('Не удалось завершить день. Попробуйте ещё раз — повторное фото не нужно.');}
        setHandoverSaveError(reason instanceof TypeError || reason instanceof EmployeeNetworkError
          ? 'Нет связи с порталом. Когда связь появится, нажмите «Сдать смену» ещё раз.'
          : reason instanceof Error ? reason.message : 'Не удалось сдать смену');
      }
    } finally {
      if (auditAttempt && auditWaitStarted !== null) sendEmployeeActivity({ kind: 'handover', context: { taskId: task.id, attemptId: auditAttempt, stage: 'waiting_end', durationMs: Math.min(21600000, Math.max(0, Date.now() - auditWaitStarted)) } });
      setIsHandoverKkmCheckPending(false);
      if (confirmationMethod) window.dispatchEvent(new Event('mobo:attention-refresh'));
      setIsSaving(false);
    }
  }

  // Compatibility for permissions issued before server-side closure was released.
  // New approvals are consumed and close the workday in the admin transaction.
  useEffect(() => {
    if (preview) return;
    const request = cashEncashmentExceptionRequestState;
    const task = activeHandoverTask;
    const isApprovedEncashmentStep = request?.status === 'approved' && !request.consumedAt && handoverSteps[handoverStep] === 'encashment';
    if (!isApprovedEncashmentStep || !task || isCompleted || isSaving) {
      if (request?.status !== 'approved') approvedCashExceptionAutoFinishRef.current = null;
      return;
    }

    const attemptKey = `${request.id}:${task.id}`;
    if (approvedCashExceptionAutoFinishRef.current === attemptKey) return;
    approvedCashExceptionAutoFinishRef.current = attemptKey;
    setMessage('Завершение согласовано. Завершаем смену…');
    void submitHandover(task);
  }, [activeHandoverTask, cashEncashmentExceptionRequestState, handoverStep, handoverSteps, isCompleted, isSaving]);

  useEffect(() => {
    if (preview) return;
    const request = closeExceptionRequestState;
    const task = shiftControlTasks.find((item) => item.category === 'handover' && item.status !== 'done') ?? null;
    if (request?.status !== 'approved' || request.consumedAt || !closeExceptionMatchesCurrentIssues || isCompleted || isSaving) {
      if (request?.status !== 'approved') approvedRequiredIssuesAutoFinishRef.current = null;
      return;
    }

    const targetKey = unfinished ? `stale:${unfinished.id}` : task ? `task:${task.id}` : activeWorkDay ? `workday:${activeWorkDay.id}` : '';
    if (!targetKey) return;
    const attemptKey = `${request.id}:${targetKey}`;
    if (approvedRequiredIssuesAutoFinishRef.current === attemptKey) return;
    approvedRequiredIssuesAutoFinishRef.current = attemptKey;
    setMessage('Завершение согласовано. Завершаем смену…');
    if (unfinished) {
      void finishUnfinishedWorkDay();
      return;
    }
    if (!task) {
      void finishWorkDay();
      return;
    }
    const savedDraft = isRecord(task.handoverData) ? draftFromHandoverData(task.handoverData) : handoverDraft;
    setHandoverDraft(savedDraft);
    void submitHandover(task, savedDraft, buildHandoverSteps(savedDraft));
  }, [activeWorkDay, closeExceptionMatchesCurrentIssues, closeExceptionRequestState, handoverDraft, isCompleted, isSaving, shiftControlTasks, staleCloseComment, staleCloseReason, unfinished]);

  async function handleHandoverPhotoSelected(task: ShiftControlTask, field: HandoverPhotoKey, file: File | null) {
    workflowEvent('handover_photo',file?'photo_selected':'photo_cancelled',task.id);
    if (preview) { preview.blocked(); return; }
    if (!file) return;
    setHandoverAttemptedStep(null);
    setHandoverSaveError('');

    try {
      setIsSaving(true);
      const nextDraft = { ...handoverDraft, [field]: file };
      setHandoverDraft(nextDraft);
      const savedTask = await saveHandoverDraft(task, nextDraft);
      const savedDraft = isRecord(savedTask.handoverData) ? draftFromHandoverData(savedTask.handoverData) : nextDraft;
      setHandoverDraft(savedDraft);
      const nextSteps = buildHandoverSteps(savedDraft);
      const isFinalStep = handoverStep >= nextSteps.length - 1;
      if (isFinalStep) {
        await submitHandover(task, savedDraft, nextSteps);
        return;
      }
      setMessage('Фото прикреплено');
      setHandoverStep((current) => Math.min(nextSteps.length - 1, current + 1));
    } catch (reason) {
      setHandoverSaveError(reason instanceof Error ? reason.message : 'Не удалось сохранить фото');
    } finally {
      setIsSaving(false);
    }
  }

  async function confirmKkmClose(task: ShiftControlTask, file: File | null, method:'photo'|'not_printed'='photo', retry=false) {
    if (preview) { preview.blocked(); return; }
    if(!file && method==='photo' && !retry)return;
    const baseDraft = activeHandoverTaskId===task.id ? handoverDraft : draftFromHandoverData(task.handoverData);
    if(file)kkmPhotoRetry.current={taskId:task.id,file};
    if(!file && method==='photo' && !hasHandoverPhoto(baseDraft.zReportPhoto) && kkmPhotoRetry.current?.taskId===task.id)file=kkmPhotoRetry.current.file;
    if (!file && method==='photo' && !hasHandoverPhoto(baseDraft.zReportPhoto)) return;
    setKkmConfirmationSavingMethod(method);
    setIsSaving(true);
    setError('');
    try {
      const nextDraft = { ...baseDraft, ...(file ? {zReportPhoto:file} : {}) };
      setHandoverDraft(nextDraft);
      const savedTask = file ? await saveHandoverDraft(task, nextDraft,method) : task;
      const savedDraft = isRecord(savedTask.handoverData) ? draftFromHandoverData(savedTask.handoverData) : nextDraft;
      setHandoverDraft(savedDraft);
      await submitHandover(task, savedDraft, buildHandoverSteps(savedDraft), method);
    } catch (reason) {
      if(reason instanceof EmployeeApiError && reason.code==='HANDOVER_CHANGED')await syncCurrentWorkdayState(true);
      setError(reason instanceof Error ? reason.message : 'Не удалось сохранить подтверждение. Попробуйте ещё раз.');
    } finally {
      setKkmConfirmationSavingMethod(null);
      setIsSaving(false);
    }
  }

  function renderPhotoInput(label: string, field: HandoverPhotoKey, task: ShiftControlTask, hint?: string, fieldError?: string, disabledReason?: string, showDisabledReason = true) {
    const file = handoverDraft[field];
    return (
      <label className='employee-photo-field grid gap-2 text-sm font-extrabold text-slate-800'>
        {label}
        {hint && <span className='text-xs font-semibold leading-snug text-slate-500'>{hint}</span>}
        {!file && (
          <span className={cn(
            'employee-photo-action flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-extrabold shadow-sm',
            disabledReason ? 'cursor-not-allowed bg-slate-200 text-slate-400' : 'cursor-pointer bg-[#111821] text-white',
          )}>
            {isSaving ? photoSavingLabel(uploadProgress) : 'Сделать фото'}
          </span>
        )}
        <input
          type='file'
          accept='image/*'
          capture='environment'
          className='sr-only'
          disabled={isSaving || Boolean(disabledReason)}
          onChange={(event) => {
            const file = event.target.files?.[0] ?? null;
            event.currentTarget.value = '';
            handleHandoverPhotoSelected(task, field, file);
          }}
        />
        {file && <span role='status' className={cn('employee-photo-status rounded-lg px-2.5 py-2 text-xs font-bold ring-1', isHandoverFile(file) ? 'bg-slate-50 text-slate-700 ring-slate-200' : 'bg-green-50 text-green-700 ring-green-100')}>
          {isHandoverFile(file) ? (isSaving ? photoSavingLabel(uploadProgress) : 'Фото выбрано. Не отправлено') : 'Фото сохранено'}
        </span>}
        {disabledReason && showDisabledReason && <span className='text-xs font-semibold text-amber-700'>{disabledReason}</span>}
        {fieldError && <span className='text-xs font-bold text-amber-700'>{fieldError}</span>}
      </label>
    );
  }

  function renderHandoverStep(task: ShiftControlTask) {
    const step = handoverSteps[handoverStep];
    const isLastStep = handoverStep === handoverSteps.length - 1;
    const stepError = handoverAttemptedStep === step ? getHandoverStepError() : '';
    const previousTerminalTask = shiftControlState.tasks
      .filter((item) => item.category === 'acquiring' && item.status === 'done' && item.completedAt)
      .sort((left, right) => new Date(right.completedAt as string | Date).getTime() - new Date(left.completedAt as string | Date).getTime())[0];
    const previousTerminalTime = terminalBoundaryTime(previousTerminalTask?.completedAt);
    const terminalPhotoHint = previousTerminalTime
      ? `Сфотографируйте чеки после ${previousTerminalTime}.`
      : previousTerminalTask
        ? 'Сфотографируйте чеки после предыдущей проверки.'
      : 'Сфотографируйте чеки с начала смены.';
    const sectionTitle = ['terminalQuestion', 'terminalReconciliation', 'terminalReceipts', 'tbankQuestion', 'tbankReceipts', 'tbankTerminal', 'zReportPhoto'].includes(step) ? 'Закрытие магазина' : 'Сдача своей кассы';
    const handoverStepTitle: Record<string, string> = {
      personalCashBalance: 'Пересчитайте наличные',
      reserveCashBalance: 'Пересчитайте резерв',
      terminalQuestion: 'Проверка операций терминала',
      terminalReconciliation: 'Сверка терминала с 1С',
      terminalReceipts: 'Чеки терминала',
      discrepancy: 'Добавьте комментарий',
      encashment: 'Инкассация',
      tbankQuestion: 'Проверьте терминал Т-Банка',
      tbankReceipts: 'Подтвердите операции Т-Банка',
      tbankTerminal: 'Сверка итогов Т-Банка',
      zReportPhoto: 'Чек закрытия смены',
    };
    const handoverIcon =
      step === 'personalCashBalance' || step === 'reserveCashBalance' || step === 'encashment'
        ? Banknote
        : step === 'terminalQuestion' || step === 'terminalReconciliation' || step === 'terminalReceipts'
          ? CreditCard
          : step === 'tbankQuestion' || step === 'tbankReceipts' || step === 'tbankTerminal'
            ? ReceiptText
            : step === 'discrepancy'
              ? TriangleAlert
              : ReceiptText;
    const HandoverIcon = handoverIcon;
    const photoFieldForStep: Partial<Record<string, HandoverPhotoKey>> = {
      encashment: 'encashmentDocumentPhoto',
      terminalReceipts: 'terminalReceiptsPhoto',
      tbankReceipts: 'tbankReceiptsPhoto',
      tbankTerminal: 'tbankTerminalReportPhoto',
      zReportPhoto: 'zReportPhoto',
    };
    const currentPhotoField = photoFieldForStep[step];
    const approvedCashEncashmentStep = step === 'encashment' && cashEncashmentExceptionRequestState?.status === 'approved';
    const photoCompletesHandoverStep = Boolean(
      currentPhotoField
      && !hasHandoverPhoto(handoverDraft[currentPhotoField])
      && !approvedCashEncashmentStep,
    );

    return (
      <div className={step === 'encashment' ? 'employee-material-form min-w-0 pt-4' : 'employee-material-focus employee-material-focus-current employee-material-form rounded-xl border-l-[5px] p-3 ring-1'}>
        {preview && <label className='mb-3 block rounded-xl bg-[#f8eee3] p-3 text-xs font-semibold text-[#493829]'>Шаг для проверки интерфейса
          <select aria-label='Шаг для проверки интерфейса' value={handoverStep} onChange={event => { setHandoverStep(Number(event.target.value)); setHandoverAttemptedStep(null); setHandoverSaveError(''); setShowCashEncashmentExceptionForm(false); setEncashmentDetailsOpen(false); }} className='mt-2 min-h-10 w-full rounded-lg border border-[#d7c4b1] bg-white px-2 text-sm'>
            {handoverSteps.map((key, index) => <option key={key} value={index}>{index + 1}. {handoverStepTitle[key] ?? key}</option>)}
          </select><span className='mt-1 block font-normal'>Переход не выполняет задачу и не сохраняет данные.</span>
        </label>}
        {step !== 'encashment' && <div className='mb-3 flex items-start justify-between gap-3'>
          <div className='flex items-start gap-2'>
            <span className='employee-material-task-glyph mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-green-50 text-green-700 ring-1 ring-green-100'>
              <HandoverIcon className='h-[26px] w-[26px]' />
            </span>
            <div>
              <p className='sr-only'>{sectionTitle}</p>
              <h3 className='mt-0.5 text-base font-extrabold text-slate-950'>{handoverStepTitle[step] ?? `Шаг ${handoverStep + 1} из ${handoverSteps.length}`}</h3>
            </div>
          </div>
        </div>}

        {Boolean(task.handoverData) && typeof task.handoverData === 'object' && (() => {
          const n=(task.handoverData as Record<string,unknown>).cashExpenseNotice as {state?:string;approvalAmount?:number;payableAmount?:number}|null;
          const savedCash=(task.handoverData as Record<string,unknown>).personalCash as {cashBalance?:number}|undefined;
          if(!n || savedCash?.cashBalance!==Number(handoverDraft.personalCashBalance))return null;
          return <div role="status" className="mb-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {Boolean(n.approvalAmount)&&<p><strong>К согласованию · {n.approvalAmount?.toLocaleString('ru-RU')} ₽</strong><br/><span className="text-xs">Заявку ещё не согласовали. Смену можно завершить.</span></p>}
            {Boolean(n.payableAmount)&&<p><strong>Оформите расходник · {n.payableAmount?.toLocaleString('ru-RU')} ₽</strong><br/><span className="text-xs">Заявка к оплате в 1С.</span></p>}
            {n.state==='documented'&&<p>Расходник подтверждён</p>}
          </div>;
        })()}
        {step === 'zReportPhoto' && renderPhotoInput('Чек закрытия смены', 'zReportPhoto', task, 'Закройте смену на кассе и сфотографируйте распечатанный чек.', stepError)}

        {step === 'personalCashBalance' && handoverExternalCashIds && (
          <p className='mb-3 text-sm font-semibold'>Инкассация учтена. Сколько осталось в кассе?</p>
        )}
        {step === 'personalCashBalance' && (
          <CashChecklistAmount value={handoverDraft.personalCashBalance} onChange={personalCashBalance=>updateHandoverDraft({personalCashBalance})} error={stepError} />
        )}

        {step === 'reserveCashBalance' && (
          <label className='grid gap-2 text-sm font-extrabold text-slate-800'>
            Фактический остаток, ₽
            <input
              type='number'
              inputMode='decimal'
              min='0'
              step='0.01'
              value={handoverDraft.reserveCashBalance}
              onChange={(event) => updateHandoverDraft({ reserveCashBalance: event.target.value })}
              className='h-11 rounded-lg border border-slate-200 bg-white px-3 text-base font-bold outline-none focus:border-primary focus:ring-2 focus:ring-primary/20'
              placeholder='0'
            />
            {stepError && <span className='text-xs font-bold text-amber-700'>{stepError}</span>}
          </label>
        )}

        {step === 'discrepancy' && (
          <div className='grid gap-3'>
            <p className='rounded-lg bg-amber-50 px-2.5 py-2 text-xs font-bold text-amber-900 ring-1 ring-amber-200'>Комментарий нужен для дополнительной проверки результата.</p>
            <label className='grid gap-1 text-xs font-extrabold text-slate-700'>
              Короткий комментарий
              <textarea
                value={handoverDraft.comment}
                onChange={(event) => updateHandoverDraft({ comment: event.target.value })}
                className='min-h-16 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold outline-none focus:border-primary focus:ring-2 focus:ring-primary/20'
                placeholder='Кратко укажите причину'
              />
            </label>
            {stepError && <p className='text-xs font-bold text-amber-700'>{stepError}</p>}
          </div>
        )}

        {step === 'encashment' && (
          <div className='grid min-w-0 gap-4'>
            {cashEncashmentExceptionRequestState?.status === 'approved' ? (
              <p role='status' className='text-sm font-semibold text-slate-700'>Завершение без инкассации согласовано.</p>
            ) : cashEncashmentExceptionRequestState?.status === 'pending' && !encashmentResumePending ? (
              <div className='grid gap-3'>
                <p role='status' className='text-sm font-semibold leading-snug text-slate-700'>Смена пока открыта.</p>
                <Button type='button' className='employee-material-secondary-action min-h-11 text-sm font-extrabold' onClick={() => setEncashmentResumePending(true)}>Всё же выполнить инкассацию</Button>
                <button type='button' className='min-h-11 text-sm font-bold text-slate-600 underline-offset-4 hover:underline' onClick={closeHandoverSheet}>Вернуться к рабочему дню</button>
              </div>
            ) : showCashEncashmentExceptionForm ? (
              <div className='grid min-w-0 gap-3'>
                <select value={cashEncashmentExceptionReason} onChange={(event) => setCashEncashmentExceptionReason(event.target.value)} className='min-h-11 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold'><option value=''>Выберите причину</option><option value='safe_access'>Нет доступа к депозитному сейфу</option><option value='handover'>Деньги переданы ответственному сотруднику</option><option value='other'>Другая причина</option></select>
                <textarea value={cashEncashmentExceptionComment} onChange={(event) => setCashEncashmentExceptionComment(event.target.value)} rows={2} maxLength={1000} placeholder='Где деньги?' className='w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold' />
                <div className='grid grid-cols-2 gap-2'><Button type='button' className='employee-material-secondary-action min-h-11 text-sm font-extrabold' disabled={isSaving} onClick={() => setShowCashEncashmentExceptionForm(false)}>Назад</Button><Button type='button' className='employee-material-primary-action min-h-11 text-sm font-extrabold' disabled={isSaving} onClick={requestCashEncashmentException}>Запросить завершение</Button></div>
              </div>
            ) : !encashmentDetailsOpen ? (
              <div className='grid gap-3'>
                {cashEncashmentExceptionRequestState?.status === 'rejected' && <p role='status' className='text-sm font-semibold text-red-800'>Запрос не согласован{cashEncashmentExceptionRequestState.decisionComment ? `: ${cashEncashmentExceptionRequestState.decisionComment}` : '. Выполните инкассацию.'}</p>}
                <div className='grid gap-2 text-sm text-slate-700'>
                  <p><strong>В кассе {formatShiftMoney(parseMoneyInput(handoverDraft.personalCashBalance) ?? 0)} ₽</strong></p>
                  <p>Если в кассе больше 50 000 ₽, для сдачи смены нужна инкассация. Сделайте её здесь.</p>
                </div>
                <div className={cn('grid gap-2', user.department === 'retail' && 'grid-cols-2')}>
                  {user.department === 'retail' && <Button type='button' className='employee-material-secondary-action min-h-12 text-sm font-extrabold' onClick={() => { updateHandoverDraft({ encashmentDirection: 'phone_reserve' }); setEncashmentDetailsOpen(true); }}>В резерв</Button>}
                  <Button type='button' className={cn(
                    user.department === 'retail' ? 'employee-material-secondary-action' : 'employee-material-primary-action',
                    'min-h-12 text-sm font-extrabold',
                  )} onClick={() => { updateHandoverDraft({ encashmentDirection: 'deposit_safe' }); setEncashmentDetailsOpen(true); }}>{user.department === 'retail' ? 'В сейф' : 'Инкассировать в сейф'}</Button>
                </div>
                <div className='flex items-center justify-between gap-3'>
                  <button type='button' className='min-h-11 text-sm font-bold text-slate-600 underline-offset-4 hover:underline' onClick={() => cashEncashmentExceptionRequestState?.status === 'pending' ? setEncashmentResumePending(false) : setHandoverStep((current) => Math.max(0, current - 1))}>Назад</button>
                  {cashEncashmentExceptionRequestState?.status !== 'pending' && <button type='button' className='min-h-11 text-sm font-bold text-slate-600 underline-offset-4 hover:underline' onClick={() => setShowCashEncashmentExceptionForm(true)}>Не могу выполнить</button>}
                </div>
              </div>
            ) : (
              <div className='grid gap-3'>
              <div className='flex items-center justify-between gap-2'>
                <p className='text-sm font-extrabold text-slate-900'>{handoverDraft.encashmentDirection === 'phone_reserve' ? 'В резерв на телефоны' : 'В депозитный сейф'}</p>
                {user.department === 'retail' && <button type='button' className='min-h-10 text-xs font-bold text-slate-600 underline-offset-4 hover:underline' onClick={() => setEncashmentDetailsOpen(false)}>Изменить</button>}
              </div>
              <label className='grid min-w-0 gap-1.5 text-sm font-extrabold text-slate-800'>
                Сумма, ₽
                <input
                  type='number'
                  inputMode='decimal'
                  min='0'
                  step='0.01'
                  value={handoverDraft.encashmentAmount}
                  onChange={(event) => updateHandoverDraft({ encashmentAmount: event.target.value })}
                  className='h-11 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-base font-bold outline-none focus:border-primary focus:ring-2 focus:ring-primary/20'
                  placeholder='0'
                />
                {stepError && parseMoneyInput(handoverDraft.encashmentAmount) === null && <span className='text-xs font-bold text-amber-700'>{stepError}</span>}
              </label>
            {renderPhotoInput(
              'Фото денег',
              'encashmentDocumentPhoto',
              task,
              'Сфотографируйте до перемещения денег.',
              stepError && parseMoneyInput(handoverDraft.encashmentAmount) !== null ? stepError : undefined,
              parseMoneyInput(handoverDraft.encashmentAmount) === null ? 'Сначала укажите сумму' : undefined,
              false,
            )}
              </div>
            )}
          </div>
        )}

        {step === 'terminalQuestion' && (
          <div className='grid gap-3'>
            <p className='text-sm font-extrabold text-slate-800'>Операции терминала</p>
            <p className='text-xs font-semibold leading-snug text-slate-500'>
              {previousTerminalTask ? 'Были новые операции после предыдущей проверки?' : 'Были операции по терминалу с начала смены?'}
            </p>
            <div className='grid grid-cols-2 gap-2'>
              <Button
                type='button'
                className={cn('h-10 shadow-none', handoverDraft.terminalHadOperations === 'yes' ? '' : 'bg-slate-100 text-slate-700 hover:bg-slate-200')}
                onClick={() => updateHandoverDraft({ terminalHadOperations: 'yes' })}
              >
                Да
              </Button>
              <Button
                type='button'
                className={cn('h-10 shadow-none', handoverDraft.terminalHadOperations === 'no' ? '' : 'bg-slate-100 text-slate-700 hover:bg-slate-200')}
                onClick={() => updateHandoverDraft({ terminalHadOperations: 'no', terminalReconciliation: '', terminalComment: '', terminalReceiptsPhoto: null })}
              >
                Нет
              </Button>
            </div>
            {stepError && <p className='text-xs font-bold text-amber-700'>{stepError}</p>}
          </div>
        )}

        {step === 'terminalReconciliation' && (
          <div className='grid gap-3'>
            <p className='text-sm font-extrabold text-slate-800'>Сверка терминала с 1С выполнена?</p>
            <div className='grid grid-cols-2 gap-2'>
              <Button type='button' className={cn('h-10 px-2 text-xs shadow-none', handoverDraft.terminalReconciliation === 'matched' ? '' : 'bg-slate-100 text-slate-700 hover:bg-slate-200')} onClick={() => updateHandoverDraft({ terminalReconciliation: 'matched', terminalComment: '' })}>Всё совпадает</Button>
              <Button type='button' className={cn('h-10 px-2 text-xs shadow-none', handoverDraft.terminalReconciliation === 'discrepancy' ? 'bg-amber-600 hover:bg-amber-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200')} onClick={() => updateHandoverDraft({ terminalReconciliation: 'discrepancy' })}>Есть расхождение</Button>
            </div>
            {handoverDraft.terminalReconciliation === 'discrepancy' && (
              <label className='grid gap-1 text-xs font-extrabold text-slate-700'>
                Что не совпадает?
                <textarea value={handoverDraft.terminalComment} onChange={(event) => updateHandoverDraft({ terminalComment: event.target.value })} className='min-h-16 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold outline-none focus:border-primary focus:ring-2 focus:ring-primary/20' placeholder='Кратко опишите расхождение' />
              </label>
            )}
            {stepError && <p className='text-xs font-bold text-amber-700'>{stepError}</p>}
          </div>
        )}

        {step === 'terminalReceipts' && (
          <div className='grid gap-3'>
            {renderPhotoInput('Чеки терминала', 'terminalReceiptsPhoto', task, terminalPhotoHint, stepError)}
          </div>
        )}

        {step === 'tbankQuestion' && (
          <div className='grid gap-3'>
            <p className='text-sm font-extrabold text-slate-800'>Операции Т-Банка</p>
            <p className='text-xs font-semibold leading-snug text-slate-500'>
              Выберите “Да” для кредитов, взносов или оплат.
            </p>
            <div className='grid grid-cols-2 gap-2'>
              <Button
                type='button'
                className={cn('h-10 shadow-none', handoverDraft.hasTbankCredit === 'yes' ? '' : 'bg-slate-100 text-slate-700 hover:bg-slate-200')}
                onClick={() => updateHandoverDraft({ hasTbankCredit: 'yes' })}
              >
                Да
              </Button>
              <Button
                type='button'
                className={cn('h-10 shadow-none', handoverDraft.hasTbankCredit === 'no' ? '' : 'bg-slate-100 text-slate-700 hover:bg-slate-200')}
                onClick={() => updateHandoverDraft({ hasTbankCredit: 'no', tbankReceiptsPhoto: null, tbankTerminalReportPhoto: null, tbankTerminalTotal: '' })}
              >
                Нет
              </Button>
            </div>
            {stepError && <p className='text-xs font-bold text-amber-700'>{stepError}</p>}
          </div>
        )}

        {step === 'tbankReceipts' && (
          <div className='grid gap-3'>
            {renderPhotoInput(
              'Чеки Т-Банка',
              'tbankReceiptsPhoto',
              task,
              'Сфотографируйте все чеки Т-Банка за смену.',
              stepError,
            )}
          </div>
        )}

        {step === 'tbankTerminal' && (
          <div className='grid gap-3'>
            <label className='grid gap-1 text-xs font-extrabold text-slate-700'>
              Сумма по сверке итогов Т-Банка
              <input
                type='number'
                inputMode='decimal'
                min='0'
                step='0.01'
                value={handoverDraft.tbankTerminalTotal}
                onChange={(event) => updateHandoverDraft({ tbankTerminalTotal: event.target.value })}
                className='h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold outline-none focus:border-primary focus:ring-2 focus:ring-primary/20'
                placeholder='0'
              />
              {stepError && hasHandoverPhoto(handoverDraft.tbankTerminalReportPhoto) && <span className='text-xs font-bold text-amber-700'>{stepError}</span>}
            </label>
            {renderPhotoInput(
              'Сверка итогов Т-Банка',
              'tbankTerminalReportPhoto',
              task,
              'Выполните «Сверку итогов» и сфотографируйте чек.',
              stepError && parseMoneyInput(handoverDraft.tbankTerminalTotal) !== null ? stepError : undefined,
              parseMoneyInput(handoverDraft.tbankTerminalTotal) === null ? 'Сначала укажите сумму по сверке итогов' : undefined,
            )}
          </div>
        )}

        {isHandoverKkmCheckPending && (
          <p role='status' className='pwa-cash-check-status mt-4 flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 ring-1 ring-slate-200'>
            <RefreshCw className='h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none' aria-hidden='true' />
            Проверяем кассу…
            <HandoverAuditShown taskId={task.id} attemptId={handoverAuditAttempt.current} stage='waiting' />
          </p>
        )}
        {!isHandoverKkmCheckPending && handoverSaveError && (
          <p className='mt-4 rounded-lg bg-red-50 px-3 py-2 text-xs font-bold leading-snug text-red-800 ring-1 ring-red-200'>
            {handoverSaveError}
            <HandoverAuditShown taskId={task.id} attemptId={handoverAuditAttempt.current} stage={handoverSaveError === 'Нет связи с порталом. Когда связь появится, нажмите «Сдать смену» ещё раз.' ? 'network_error' : 'save_error'} />
          </p>
        )}

        {approvedCashEncashmentStep ? (
          <p className='mt-4 rounded-lg bg-slate-50 px-3 py-2 text-center text-xs font-extrabold text-slate-600 ring-1 ring-slate-200'>Завершаем рабочий день…</p>
        ) : showCashEncashmentExceptionForm || (step === 'encashment' && !encashmentDetailsOpen) ? null : (
        <div className={cn('mt-4 grid gap-2', photoCompletesHandoverStep ? 'grid-cols-1' : 'grid-cols-2')}>
          <Button
            type='button'
            className='employee-material-secondary-action min-h-10 text-xs font-extrabold'
            onClick={() => {
              if (step === 'encashment' && encashmentDetailsOpen) {
                setEncashmentDetailsOpen(false);
                setHandoverAttemptedStep(null);
                return;
              }
              if (handoverStep === 0) {
                closeHandoverSheet();
                return;
              }
              setHandoverStep((current) => Math.max(0, current - 1));
              setHandoverAttemptedStep(null);
              setHandoverSaveError('');
              setError('');
            }}
            disabled={isSaving}
          >
            {handoverStep === 0 ? 'Отмена' : 'Назад'}
          </Button>
          {!photoCompletesHandoverStep && <Button
            type='button'
            className='employee-material-primary-action min-h-10 text-xs font-extrabold'
            onClick={async () => {
              const currentError = getHandoverStepError();
              if (currentError) {
                setHandoverAttemptedStep(step);
                return;
              }
              setHandoverAttemptedStep(null);
              setHandoverSaveError('');
              setError('');
              try {
                setIsSaving(true);
                const nextDraft = handoverDraft;
                const savedTask = await saveHandoverDraft(task, nextDraft);
                const savedDraft = isRecord(savedTask.handoverData) ? draftFromHandoverData(savedTask.handoverData) : nextDraft;
                setHandoverDraft(savedDraft);
                const nextSteps = buildHandoverSteps(savedDraft);
                if (handoverStep >= nextSteps.length - 1) {
                  await submitHandover(task, savedDraft, nextSteps);
                  return;
                }
                setHandoverStep((current) => Math.min(nextSteps.length - 1, current + 1));
              } catch (reason) {
                void syncCurrentWorkdayState(true);
                setHandoverSaveError(reason instanceof Error ? reason.message : 'Не удалось сохранить шаг');
              } finally {
                setIsSaving(false);
              }
            }}
            disabled={isSaving}
          >
            {isLastStep ? 'Сдать смену' : 'Далее'}
          </Button>}
        </div>
        )}
      </div>
    );
  }

  const WorkdayRoot = mobileNavigation ? 'div' : 'main';
  return (
    <EmployeeRetailPromoProvider key={user.id} participant={payrollEnabled && retailPromoParticipant} employeeId={user.id} today={today} payrollOpen={activeTab === 'payroll'}>
    <WorkdayRoot className={cn(mobileNavigation ? 'portal-neutral-design employee-material-ui procurement-embedded-workday' : 'portal-neutral-design employee-material-ui min-h-[100dvh] overflow-x-clip bg-[#151a1d] text-slate-950 md:px-6 md:py-6', paletteClass, activeTab === 'payroll' && 'payroll-phone')}>
      <EmployeeCloseBlockedSheet
        open={closeBlockedSheetOpen}
        items={attentionItems}
        blocked={showCloseResolution}
        savedBalanceLabel={savedBalanceLabel}
        helpPending={currentCloseExceptionStatus === 'pending'}
        onClose={() => setCloseBlockedSheetOpen(false)}
        onRequestHelp={() => {
          setCloseBlockedSheetOpen(false);
          setError('');
          setCloseResolutionOpen(true);
        }}
      />
      {closeResolutionOpen && showCloseResolution && showKkmConfirmation && (
        <div className='employee-workday-sheet-overlay fixed inset-0 z-[125] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px] md:items-center md:p-6' role='dialog' aria-modal='true' aria-labelledby='kkm-resolution-title'>
          <div className='employee-material-sheet flex w-full max-w-[520px] flex-col overflow-hidden rounded-t-[28px] bg-white shadow-2xl md:rounded-[28px]'>
            <div className='shrink-0 px-5 pt-4'>
              <BottomSheetDragHandle onDismiss={() => setCloseResolutionOpen(false)} disabled={isSaving} />
              <div className='flex items-start justify-between gap-3'>
                <div>
                  <h2 id='kkm-resolution-title' className='text-xl font-black leading-tight text-slate-950'>{closeResolutionPath === 'photo' ? 'Чек закрытия смены' : 'Закрытие кассы'}{handoverTask && <HandoverAuditShown taskId={handoverTask.id} attemptId={handoverAuditAttempt.current} stage='kkm_question' />}</h2>
                </div>
                <button type='button' onClick={() => setCloseResolutionOpen(false)} disabled={isSaving} className='employee-material-sheet-close flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600' aria-label='Закрыть'><X className='h-5 w-5' /></button>
              </div>
            </div>
            <div className='min-w-0 overflow-y-auto px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5'>
              {closeResolutionPath === null ? (
                <div className='grid gap-3'>
                  <p className='text-sm font-bold text-slate-700'>Чек закрытия смены распечатался?</p>
                  <button type='button' className='employee-material-secondary-action min-h-12 rounded-xl px-4 text-left font-extrabold' onClick={() => setCloseResolutionPath('photo')}>Чек распечатался</button>
                  <button type='button' className='employee-material-secondary-action min-h-12 rounded-xl px-4 text-left font-extrabold' onClick={() => setCloseResolutionPath('technical')}>Чек не распечатался</button>
                </div>
              ) : (
                <div className='grid gap-4'>
                  {closeResolutionPath === 'technical' && <button type='button' className='flex min-h-11 items-center gap-1 text-left text-sm font-bold text-slate-600' onClick={() => setCloseResolutionPath('photo')} disabled={isSaving}><ChevronLeft className='h-4 w-4' />Назад</button>}
                  {closeResolutionPath === 'photo' ? (
                    <div className='grid gap-3'>
                      <p className='text-sm font-semibold text-slate-700'>Касса печатает бумажный чек после закрытия смены. Сфотографируйте его целиком.</p>
                      {hasHandoverPhoto(handoverDraft.zReportPhoto) && <p className='text-sm font-semibold text-slate-600'>Предыдущее фото уже прикреплено.</p>}
                      {handoverTask && <label className='employee-material-secondary-action flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 text-sm font-extrabold'>
                        <Camera className='h-5 w-5' />{isSaving ? photoSavingLabel(uploadProgress) : 'Сфотографировать чек'}
                        <input type='file' accept='image/*' capture='environment' className='sr-only' disabled={isSaving} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.currentTarget.value = ''; void confirmKkmClose(handoverTask, file); }} />
                      </label>}
                    </div>
                  ) : (
                    <div className='grid gap-3'>
                      <h3 className='text-base font-black text-slate-950'>Почему не распечатался чек?</h3>
                      <select value={closeExceptionReason} onChange={(event) => setCloseExceptionReason(event.target.value)} className='min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold'><option value=''>Выберите причину</option><option value='power'>Нет света</option><option value='internet'>Нет интернета</option><option value='one_c'>Не работает 1С</option><option value='kkm'>Не работает касса</option><option value='other'>Другая причина</option></select>
                      {closeReasonRequiresComment(closeExceptionReason) && <textarea value={closeExceptionComment} onChange={(event) => setCloseExceptionComment(event.target.value)} rows={3} maxLength={1000} className='w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold' placeholder='Что произошло? Коротко' aria-label='Что произошло?' />}
                      <Button type='button' className='employee-material-primary-action min-h-12 w-full font-extrabold' disabled={isSaving || !closeExceptionReason || (closeReasonRequiresComment(closeExceptionReason) && !closeExceptionComment.trim())} onClick={requestCloseException}>Запросить завершение</Button>
                    </div>
                  )}
                  {error && <p role='alert' className='rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-800'>{error}</p>}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {closeResolutionOpen && showCloseResolution && !showKkmConfirmation && (
        <div className='employee-workday-sheet-overlay fixed inset-0 z-[125] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px] md:items-center md:p-6' role='dialog' aria-modal='true' aria-labelledby='close-exception-sheet-title'>
          <div className='employee-material-sheet flex w-full max-w-[520px] flex-col overflow-hidden rounded-t-[28px] bg-white shadow-2xl md:rounded-[28px]'>
            <div className='shrink-0 px-5 pt-4'>
              <BottomSheetDragHandle onDismiss={() => setCloseResolutionOpen(false)} disabled={isSaving} />
              <div className='flex items-start justify-between gap-3'>
                <div>
                  <h2 id='close-exception-sheet-title' className='text-xl font-black leading-tight text-slate-950'>Почему не получается?</h2>
                  <p className='mt-1 text-sm font-semibold text-slate-500'>Запрос на завершение смены с неисправленной ошибкой.</p>
                </div>
                <button type='button' onClick={() => setCloseResolutionOpen(false)} disabled={isSaving} className='employee-material-sheet-close flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600' aria-label='Закрыть'><X className='h-5 w-5' /></button>
              </div>
            </div>
            <div className='min-w-0 overflow-y-auto px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5'>
              <div className='grid gap-3'>
                {unfinished && <p className='text-sm font-semibold text-slate-600'>После согласования предыдущая смена завершится.</p>}
                <select value={closeExceptionReason} onChange={(event) => setCloseExceptionReason(event.target.value)} className='min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold' aria-label='Техническая причина'><option value=''>Выберите причину</option><option value='power'>Нет света</option><option value='internet'>Нет интернета</option><option value='one_c'>Не работает 1С</option><option value='kkm'>Не работает касса</option><option value='other'>Другая причина</option></select>
                {closeReasonRequiresComment(closeExceptionReason) && <textarea value={closeExceptionComment} onChange={(event) => setCloseExceptionComment(event.target.value)} rows={3} maxLength={1000} className='w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold' placeholder='Что произошло? Коротко' aria-label='Что произошло?' />}
                {error && <p role='alert' className='rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-800'>{error}</p>}
                <Button type='button' className='employee-material-primary-action min-h-12 w-full font-extrabold' disabled={isSaving || !closeExceptionReason || (closeReasonRequiresComment(closeExceptionReason) && !closeExceptionComment.trim())} onClick={requestCloseException}>Запросить завершение</Button>
              </div>
            </div>
          </div>
        </div>
      )}
      <StaleWorkdayCloseSheet
        open={staleCloseOpen}
        proposalDay={previousWorkDay ? { date: previousWorkDay.date, dateLabel: formatDateLabel(previousWorkDay.date), startLabel: formatTime(previousWorkDay.startedAt) } : undefined}
        shiftLabel={previousWorkDay?.shiftLabel || ''}
        reason={staleCloseReason}
        comment={staleCloseComment}
        saving={isSaving}
        attendanceOnly={needsWorkdayEndReminder(user) || usesRetailCashHandover(user)}
        onReasonChange={(reason) => { setStaleCloseReason(reason); if (reason !== 'other') setStaleCloseComment(''); }}
        onCommentChange={setStaleCloseComment}
        onClose={() => setStaleCloseOpen(false)}
        onSubmit={finishUnfinishedWorkDay}
      />
      {activeHandoverTask && !showCloseResolution && (
        <CashChecklistSheet hidden={handoverExitPromptOpen} handle={<BottomSheetDragHandle onDismiss={closeHandoverSheet} disabled={isSaving} />} audit={activeHandoverTask && <HandoverAuditShown taskId={activeHandoverTask.id} attemptId={handoverAuditAttempt.current} stage='form_open' />} title={handoverSteps[handoverStep] === 'encashment' ? cashEncashmentExceptionRequestState?.status === 'pending' && !encashmentResumePending ? 'Ожидает согласования' : showCashEncashmentExceptionForm ? 'Без инкассации' : 'Инкассация' : 'Сдача смены'} step={handoverStep+1} total={handoverSteps.length} onClose={closeHandoverSheet} busy={isSaving}>{renderHandoverStep(activeHandoverTask)}</CashChecklistSheet>
      )}
      {handoverExitPromptOpen && (
        <div className='employee-workday-sheet-overlay fixed inset-0 z-[125] flex items-end justify-center bg-slate-950/50 md:items-center md:p-6' role='alertdialog' aria-modal='true' aria-labelledby='handover-exit-title' aria-describedby='handover-exit-description'>
          <div className='employee-material-sheet w-full max-w-[420px] rounded-t-[28px] bg-white p-5 shadow-2xl md:rounded-[28px]'>
            <h2 id='handover-exit-title' className='text-lg font-black text-slate-950'>Выйти из сдачи смены?</h2>
            <p id='handover-exit-description' className='mt-2 text-sm font-medium leading-snug text-slate-600'>Данные текущего шага не сохранятся. Пройденные шаги останутся.</p>
            <div className='mt-5 grid grid-cols-2 gap-2'>
              <Button type='button' className='employee-material-secondary-action min-h-11' onClick={() => setHandoverExitPromptOpen(false)}>Продолжить</Button>
              <Button type='button' className='employee-material-primary-action min-h-11' onClick={confirmHandoverExit}>Выйти</Button>
            </div>
          </div>
        </div>
      )}
      {openShiftTaskId !== null && (() => {
        const task = shiftControlState.tasks.find((item) => item.id === openShiftTaskId);
        if (!task || task.category === 'opening' || task.category === 'handover') return null;
        return (
          <div className='employee-workday-sheet-overlay fixed inset-0 z-[115] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px] md:items-center md:p-6' role='dialog' aria-modal='true' aria-labelledby='shift-task-sheet-title'>
            <div className='employee-material-sheet flex max-h-[90dvh] w-full max-w-[520px] flex-col overflow-hidden rounded-t-[28px] bg-white shadow-2xl md:max-h-[calc(100dvh-3rem)] md:rounded-[28px]'>
              <div className='shrink-0 px-5 pt-4'>
                <BottomSheetDragHandle onDismiss={closeShiftTaskSheet} disabled={isSaving} />
                <div className='flex items-start justify-between gap-3'>
                  <h2 id='shift-task-sheet-title' className='text-xl font-black leading-tight text-slate-950'>{shiftTaskTitle(task)}</h2>
                  <button type='button' onClick={closeShiftTaskSheet} disabled={isSaving} className='employee-material-sheet-close flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600' aria-label='Закрыть'><X className='h-5 w-5' /></button>
                </div>
              </div>
              <div className='overflow-y-auto px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]'>
                {renderShiftTaskAction(task, true, true)}
              </div>
            </div>
          </div>
        );
      })()}
      {deviationSheetKind && (() => {
        const isLate = deviationSheetKind === 'late_arrival';
        const reasons = isLate ? lateArrivalReasons : earlyFinishReasons;
        const valid = Boolean(deviationReason) && (deviationReason !== 'other' || Boolean(deviationComment.trim()));
        return (
          <div className='employee-workday-sheet-overlay fixed inset-0 z-[110] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px]' role='dialog' aria-modal='true' aria-label={isLate ? 'Опоздание' : 'Завершить раньше'}>
            <div className='employee-material-sheet max-h-[92dvh] w-full max-w-[520px] overflow-y-auto rounded-t-[28px] px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5'>
              <BottomSheetDragHandle onDismiss={() => setDeviationSheetKind(null)} disabled={isSaving} />
              <div className='flex items-start justify-between gap-3'>
                <div className='min-w-0'>
                  <h2 className='employee-material-sheet-title text-2xl font-black leading-tight text-slate-950'>{isLate ? 'Опоздание' : 'Завершить раньше'}</h2>
                  {!isLate && <p className='employee-material-sheet-description mt-1 text-sm font-semibold leading-snug text-slate-500'>Укажите время — откроется сдача смены.</p>}
                </div>
                <button type='button' onClick={() => setDeviationSheetKind(null)} disabled={isSaving} className='employee-material-sheet-close flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600' aria-label='Закрыть'>
                  <X className='h-5 w-5' />
                </button>
              </div>
              <div className='mt-5 grid gap-3'>
                {isLate ? (
                  <div className='rounded-xl bg-amber-50 px-3.5 py-3 ring-1 ring-amber-100'>
                    <div className='flex items-center justify-between gap-3'><span className='text-xs font-extrabold text-amber-800'>Опоздание</span><span className='text-sm font-black text-amber-900'>{activeWorkDay?.lateMinutes ?? 0} мин</span></div>
                  </div>
                ) : (
                  <label className='grid gap-2 text-[15px] font-extrabold text-slate-900'>Во сколько заканчиваете
                    <input type='time' value={earlyFinishTime} onChange={(event) => setEarlyFinishTime(event.target.value)} className='h-14 rounded-2xl border border-[#e2d9cc] bg-white px-4 text-[22px] font-black tabular-nums text-slate-950' />
                  </label>
                )}
                <fieldset className={isLate ? 'employee-material-form rounded-xl p-3' : 'grid gap-2'}>
                  <legend className={isLate ? 'px-1 text-sm font-extrabold text-slate-800' : 'mb-2 text-[15px] font-extrabold text-slate-900'}>{isLate ? 'Почему опоздали?' : 'Причина'}</legend>
                  <div className={isLate ? 'mt-1 grid grid-cols-2 gap-2' : 'grid gap-2'}>
                    {Object.entries(reasons).map(([value, label]) => (
                      <button key={value} type='button' aria-pressed={deviationReason === value} onClick={() => setDeviationReason(value)} className={cn('employee-material-reason-choice flex min-h-12 items-center rounded-xl px-2 text-sm font-bold leading-tight ring-1 transition', isLate ? 'justify-center text-center' : '!min-h-[52px] !justify-between !rounded-2xl !px-4 text-left', isLate && value === 'other' && 'col-span-2', deviationReason === value ? 'is-selected bg-blue-50 text-slate-900 ring-blue-300' : 'bg-white text-slate-600 ring-slate-200')}>{isLate ? lateArrivalChoiceLabels[value as keyof typeof lateArrivalReasons] : <><span>{label}</span>{deviationReason !== value && <span aria-hidden='true' className='h-5 w-5 shrink-0 rounded-full bg-white ring-2 ring-[#d8cfc3]' />}</>}</button>
                    ))}
                  </div>
                  {deviationReason === 'other' && <textarea value={deviationComment} onChange={(event) => setDeviationComment(event.target.value)} rows={2} className='mt-3 w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-950 outline-none focus:border-green-500 focus:ring-2 focus:ring-green-100' placeholder='Коротко опишите причину' />}
                </fieldset>
                {error && <p className='rounded-xl bg-rose-50 px-3 py-2.5 text-sm font-bold text-rose-800 ring-1 ring-rose-100'>{error}</p>}
                <Button type='button' className='employee-material-green-action h-14 w-full rounded-xl text-base font-black' disabled={!valid || isSaving} onClick={() => void submitWorkdayDeviation()}>
                  {isLate ? 'Сохранить и продолжить' : 'Начать сдачу смены'}
                </Button>
              </div>
            </div>
          </div>
        );
      })()}
      {usesWorkdayQrPhotoFallback(user) ? (
        <WorkdayQrPhotoScanner
          ref={qrPhotoRef}
          open={qrScannerOpen}
          userDepartment={user.department}
          onCancel={() => setQrScannerOpen(false)}
          onAccepted={handleQrAccepted}
        />
      ) : qrScannerOpen ? (
        <WorkdayQrScanner
          userDepartment={user.department}
          onCancel={() => setQrScannerOpen(false)}
          onPreviewNext={preview ? () => { setQrScannerOpen(false); setShiftSelectionHint('Проверка интерфейса: выбор смены не начнёт рабочий день.'); setShiftPickerOpen(true); } : undefined}
          onAccepted={handleQrAccepted}
        />
      ) : null}
      {shiftPickerOpen && !workDay && (
        <div className='employee-workday-sheet-overlay fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-[2px]' role='dialog' aria-modal='true' aria-label='Выбор смены'>
          <div className='employee-material-sheet w-full max-w-[520px] overflow-y-auto rounded-t-[28px] bg-white px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5 shadow-2xl'>
            <BottomSheetDragHandle onDismiss={() => setShiftPickerOpen(false)} disabled={isSaving} />
            <div className='flex items-start justify-between gap-3'>
              <div>
                <p className='text-xs font-black uppercase tracking-[0.18em] text-green-700'>{preview ? 'Проверка интерфейса' : 'QR подтверждён'}</p>
                <h2 className='mt-1 text-2xl font-black text-slate-950'>Выберите смену</h2>
                <p className='mt-1 text-sm font-semibold text-slate-500'>{shiftSelectionHint}</p>
              </div>
              <button
                type='button'
                onClick={() => setShiftPickerOpen(false)}
                className='flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600'
                aria-label='Закрыть без изменений'
              >
                <ChevronDown className='h-5 w-5' />
              </button>
            </div>
            <div className='mt-5 grid gap-2'>
              {recommendedStartShiftCodes.length > 0 && <p className='mb-1 text-xs font-bold text-slate-500'>{startRecommendationHint || 'По графику на сегодня'}</p>}
              {(recommendedStartShiftCodes.length ? availableStartShiftOptions.filter(shift=>recommendedStartShiftCodes.includes(shift.code)) : availableStartShiftOptions).map((shift) => (
                <button key={shift.code} type='button' disabled={isSaving} onClick={() => void chooseShiftAfterQr(shift.code)}
                  className='employee-material-choice flex min-h-14 items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-4 text-left text-base font-black text-slate-950 transition active:scale-[0.99] disabled:opacity-60'>
                  <span>{shiftLabel(shift.code)}</span><span className='text-xs font-extrabold uppercase text-green-700'>Начать</span>
                </button>
              ))}
              {recommendedStartShiftCodes.length > 0 && availableStartShiftOptions.some(shift=>!recommendedStartShiftCodes.includes(shift.code)) && (
                <div className='mt-2 grid gap-2 border-t border-slate-200 pt-3'>
                  <p className='mb-1 text-xs font-bold text-slate-500'>Другая смена</p>
                  {availableStartShiftOptions.filter(shift=>!recommendedStartShiftCodes.includes(shift.code)).map((shift) => (
                    <button key={shift.code} type='button' disabled={isSaving} onClick={() => void chooseShiftAfterQr(shift.code)}
                      className='employee-material-choice flex min-h-12 items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 text-left text-sm font-extrabold text-slate-800 transition active:scale-[0.99] disabled:opacity-60'>
                      <span>{shiftLabel(shift.code)}</span><span className='text-xs font-extrabold text-green-700'>Начать</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {mineShiftOpen && workDay && (() => {
        const pick = mineShiftOptions?.find((item) => item.code === mineShiftPick) ?? null;
        const canEarly = Boolean(activeWorkDay && shiftControlState.run && !earlyFinishDeviation && shiftEnd !== null && shiftEnd !== undefined && getMoscowMinutes(displayNow) < shiftEnd);
        const canWrongShift = shiftCorrectionState.canCorrect;
        const longer = (item: { endMinutes: number }) => (workDay.shiftEndMinutes ?? 0) < item.endMinutes;
        const rows: Array<{ key: string; icon: 'clock' | 'exit' | 'swap'; title: string; hint: string; onClick: () => void }> = [
          ...(mineShiftOptions ?? []).filter(longer).map((item) => ({ key: item.code, icon: 'clock' as const, title: 'Задержаться', hint: `Смена продлится до ${minutesToTime(item.endMinutes)}`, onClick: () => setMineShiftPick(item.code) })),
          ...(canEarly ? [{ key: 'early', icon: 'exit' as const, title: 'Завершить раньше', hint: 'Сдать смену и указать причину', onClick: () => { setMineShiftOpen(false); openEarlyFinishSheet(); } }] : []),
          ...(canWrongShift ? [{ key: 'wrong', icon: 'swap' as const, title: 'Выбрал не ту смену', hint: 'Исправить в первые 5 минут', onClick: () => { setMineShiftOpen(false); void openShiftCorrection(); } }] : []),
        ];
        return (
        <div className='employee-workday-sheet-overlay fixed inset-0 z-[125] flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-[2px]' role='dialog' aria-modal='true' aria-label='Моя смена'>
          <div className='employee-material-sheet w-full max-w-[520px] overflow-y-auto rounded-t-[28px] bg-[#fbfaf7] px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-3 shadow-2xl'>
            <BottomSheetDragHandle onDismiss={() => setMineShiftOpen(false)} disabled={isSaving} />
            <div className='mt-2 flex items-center justify-between gap-3'>
              {pick
                ? <button type='button' disabled={isSaving} onClick={() => { setMineShiftPick(null); setMineShiftError(''); }} className='-ml-2 flex h-10 items-center gap-1 rounded-full px-2 text-sm font-bold text-[#7a4a2c]'><ChevronLeft className='h-5 w-5' aria-hidden='true' />Назад</button>
                : <h2 className='text-[22px] font-black leading-tight text-slate-950'>Моя смена</h2>}
              <button type='button' onClick={() => setMineShiftOpen(false)} className='flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#efece6] text-slate-600' aria-label='Закрыть без изменений'><X className='h-4 w-4' /></button>
            </div>
            {!pick && (
              <>
                <p className='mt-1 flex items-center gap-1.5 text-sm font-semibold text-slate-500'><Clock3 className='h-4 w-4' aria-hidden='true' />Сегодня · {workDay.shiftLabel}</p>
                <div className='mt-5 grid gap-2.5'>
                  {mineShiftOptions === null && <p className='py-4 text-sm font-semibold text-slate-500'>Проверяем…</p>}
                  {rows.map((row) => (
                    <button key={row.key} type='button' onClick={row.onClick} className='flex min-h-[68px] items-center gap-3.5 rounded-[20px] !border !border-[#e8e3db] !bg-white px-4 py-3 text-left !shadow-none transition active:scale-[0.99] active:!bg-[#f6f2ec]'>
                      <span className='flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#f3e6dc] text-[#945e3b]'>{row.icon === 'clock' ? <Clock3 className='h-5 w-5' aria-hidden='true' /> : row.icon === 'exit' ? <LogOut className='h-5 w-5' aria-hidden='true' /> : <RefreshCw className='h-5 w-5' aria-hidden='true' />}</span>
                      <span className='min-w-0 flex-1'><span className='block text-[15px] font-extrabold leading-tight text-slate-950'>{row.title}</span><span className='mt-0.5 block text-[13px] font-medium text-slate-500'>{row.hint}</span></span>
                      <ChevronRight className='h-5 w-5 shrink-0 text-slate-300' aria-hidden='true' />
                    </button>
                  ))}
                  {mineShiftOptions !== null && rows.length === 0 && <p className='rounded-2xl bg-white px-4 py-4 text-sm font-semibold text-slate-600 ring-1 ring-[#e8e3db]'>{mineShiftError || 'Сейчас изменить смену нельзя. Если нужно, напишите администратору.'}</p>}
                </div>
              </>
            )}
            {pick && (
              <div className='mt-2'>
                <h2 className='text-[22px] font-black leading-tight text-slate-950'>Задержаться</h2>
                <div className='mt-4 flex items-center gap-2.5'>
                  <span className='flex-1 rounded-2xl bg-[#efece6] px-3 py-3 text-center'><span className='block text-[11px] font-bold uppercase tracking-wide text-slate-500'>Было</span><span className='block text-base font-extrabold tabular-nums text-slate-600'>{workDay.shiftLabel}</span></span>
                  <ChevronRight className='h-5 w-5 shrink-0 text-slate-400' aria-hidden='true' />
                  <span className='flex-1 rounded-2xl bg-[#f3e6dc] px-3 py-3 text-center ring-1 ring-[#e3c9b4]'><span className='block text-[11px] font-bold uppercase tracking-wide text-[#945e3b]'>Станет</span><span className='block text-base font-black tabular-nums text-slate-950'>{pick.label}</span></span>
                </div>
                <p className='mt-4 text-[14px] font-medium leading-snug text-slate-500'>Сдача смены и напоминания сдвинутся на {minutesToTime(pick.endMinutes)}.</p>
                {mineShiftError && <p role='alert' className='mt-3 text-sm font-bold text-red-700'>{mineShiftError}</p>}
                <button type='button' disabled={isSaving} onClick={() => void confirmMineShift()} className='mt-5 h-14 w-full rounded-2xl !bg-[#24282d] text-base font-extrabold !text-white transition active:scale-[0.99] disabled:opacity-60'>{isSaving ? 'Сохраняем…' : `Продлить до ${minutesToTime(pick.endMinutes)}`}</button>
              </div>
            )}
          </div>
        </div>
        );
      })()}
      {shiftCorrectionOpen && workDay && (
        <div className='employee-workday-sheet-overlay fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-[2px]' role='dialog' aria-modal='true' aria-label='Исправление смены'>
          <div className='employee-material-sheet w-full max-w-[520px] overflow-y-auto rounded-t-[28px] bg-white px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5 shadow-2xl'>
            <BottomSheetDragHandle onDismiss={() => setShiftCorrectionOpen(false)} disabled={isSaving} />
            <div className='flex items-start justify-between gap-3'>
              <div>
                <p className='text-xs font-black uppercase tracking-[0.18em] text-green-700'>Исправление доступно 5 минут</p>
                <h2 className='mt-1 text-2xl font-black text-slate-950'>Выберите правильную смену</h2>
                <p className='mt-1 text-sm font-semibold text-slate-500'>{shiftCorrectionHint}</p>
              </div>
              <button
                type='button'
                onClick={() => setShiftCorrectionOpen(false)}
                className='flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600'
                aria-label='Закрыть без изменений'
              >
                <ChevronDown className='h-5 w-5' />
              </button>
            </div>
            <div className='mt-5 grid gap-2'>
              {availableShiftOptions.filter((shift) => shiftCorrectionCodes.includes(shift.code)).map((shift) => (
                <button
                  key={shift.code}
                  type='button'
                  disabled={isSaving}
                  onClick={() => void correctShift(shift.code)}
                  className='employee-material-choice flex min-h-14 items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-4 text-left text-base font-black text-slate-950 transition active:scale-[0.99] disabled:opacity-60'
                >
                  <span>{shiftLabel(shift.code)}</span>
                  <span className='text-xs font-extrabold uppercase text-green-700'>Исправить</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      <div className={mobileNavigation ? 'flex min-w-0 flex-col' : 'employee-material-shell relative mx-auto flex min-h-screen w-full max-w-[520px] flex-col bg-[#f7faf8] shadow-[0_0_70px_rgba(0,0,0,0.24)] ring-1 ring-white/10 md:min-h-[calc(100vh-3rem)] md:overflow-hidden md:rounded-[28px]'}>
        {!mobileNavigation && <EmployeePortalHeader name={user.name} meta={`${departmentLabel(user.department)} · ${employeeHeaderDateLabel(today)}`} />}

        <div className={cn(
          activeTab === 'payroll' ? 'flex-1' : 'flex-1 px-4',
          activeTab !== 'payroll' && 'pt-2',
          activeTab === 'payroll' ? '' : activeTab === 'schedule' && bulkScheduleMode
            ? 'pb-[calc(8.75rem+env(safe-area-inset-bottom))]'
            : 'pb-[calc(5.75rem+env(safe-area-inset-bottom))]',
        )}>
          <span id='pwa-work-help-target' hidden />
          {activeTab === 'day' && <EmployeeAppSetupProposal />}
          {activeTab === 'day' && activeWorkDay && <button
            type='button'
            className={cn('pwa-studio-only pwa-shift-dock', showCloseResolution && 'pwa-shift-dock-blocked')}
            style={{ display: 'none' }}
            onClick={() => document.getElementById('pwa-current-action')?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}
          >
            <span><strong>{showCloseResolution ? 'Смена не закрыта' : 'Смена открыта'}</strong><small>{showCloseResolution ? currentCloseExceptionStatus === 'pending' ? 'Ожидает согласования' : 'Нужно завершить сдачу' : workDay?.shiftLabel}</small></span>
            <span className='pwa-dock-action'>{showCloseResolution ? 'Продолжить' : 'К чек-листу'} <ChevronRight className='h-4 w-4' aria-hidden='true' /></span>
          </button>}
          {cashVolatilePhotoCount > 0 ? (
            <div id='cash-photo-not-saved' role='alert' className='pwa-connection-status employee-material-alert-card mb-4 flex items-start gap-3 rounded-2xl px-4 py-3'>
              <Camera className='mt-0.5 h-5 w-5 shrink-0' aria-hidden='true' />
              <div className='min-w-0 flex-1'>
                <p className='text-sm font-extrabold'>Фото не сохранено. Не кладите деньги в сейф.</p>
                <p className='mt-1 text-xs font-semibold leading-relaxed'>Первый снимок остаётся в открытом приложении. Не закрывайте его до отправки. Новый снимок не нужен.</p>
              </div>
              <button type='button' className='employee-material-secondary-action flex h-11 w-11 shrink-0 items-center justify-center' aria-label='Отправить исходное фото повторно' disabled={cashOutboxSyncing} onClick={() => void flushCashOutbox(true)}><RefreshCw className={cn('h-4 w-4', cashOutboxSyncing && 'animate-spin')} aria-hidden='true' /></button>
            </div>
          ) : cashOutboxCount > 0 && !cashDuplicateItem ? (
              <div role='status' className='pwa-connection-status mb-4 flex items-center gap-3 rounded-2xl px-4 py-3 employee-material-info-card'>
                <Camera className='h-5 w-5 shrink-0 text-slate-500' aria-hidden='true' />
                <div className='min-w-0 flex-1'><p className='text-sm font-extrabold'>Фото сохранено на телефоне</p><p className='mt-0.5 text-xs font-semibold opacity-80'>{isOnline ? 'Отправим автоматически' : 'Нет связи. Отправим автоматически.'}</p></div>
              </div>
          ) : !isOnline || cashDuplicateItem ? <div role='status' className={`pwa-connection-status mb-4 rounded-2xl px-4 py-3 ${isOnline ? 'employee-material-info-card text-slate-900' : 'employee-material-alert-card text-amber-950'}`}>
              <div className='flex flex-wrap items-start gap-3'>
                <span className={`employee-material-status-dot mt-1 ${isOnline ? 'employee-material-status-dot-slate' : 'employee-material-status-dot-amber'}`} />
                <div className='min-w-0 flex-1'>
                  <p className='text-sm font-extrabold'>{cashDuplicateItem ? 'Проверьте инкассацию' : 'Нет связи с порталом'}</p>
                  <p className='mt-0.5 text-xs font-semibold leading-relaxed opacity-80'>
                    {cashDuplicateItem ? 'Другая инкассация уже сохранена. Уточните: это повтор или новая передача денег.' : 'Данные обновятся после восстановления связи.'}
                  </p>
                </div>
                {cashDuplicateItem?.duplicateOf && <Button type='button' onClick={() => void openCashOperation(cashDuplicateItem.direction as CashOperation['direction'])} disabled={isSaving}>Проверить инкассацию</Button>}
              </div>
            </div> : null}
          {activeTab === 'day' && previousWorkDay && !canResolvePreviousKkm && !appSetupProposal?.finishProposal && (
            <Card className='mb-4 space-y-3 rounded-[24px] border-amber-200 bg-white p-4'>
              <h2 className='text-xl font-black text-slate-950'>{needsWorkdayEndReminder(user) ? 'Завершить рабочий день' : 'Сдать смену'} · {formatDateLabel(previousWorkDay.date)}</h2>
              <div className='rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-3' role='status'>
                <p className='text-base font-black text-amber-950'>{needsWorkdayEndReminder(user) ? 'Предыдущий рабочий день не завершён' : 'Предыдущая смена не закрыта'}</p>
                <p className='mt-1 text-sm font-semibold leading-snug text-amber-900'>{needsWorkdayEndReminder(user) ? 'Укажите фактическое окончание и причину поздней отметки.' : 'Укажите причину, чтобы закрыть её.'}</p>
              </div>
              <Button className='employee-material-primary-action min-h-12 w-full text-sm font-extrabold' onClick={() => setStaleCloseOpen(true)}>
                {needsWorkdayEndReminder(user) ? 'Указать окончание дня' : 'Продолжить сдачу смены'}
              </Button>
            </Card>
          )}

          {error && (
            <div
              role='alert'
              className='employee-material-toast fixed inset-x-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-[488px] items-start gap-2.5 rounded-2xl bg-red-50 px-4 py-3 text-sm font-extrabold leading-snug text-red-900 shadow-2xl ring-1 ring-red-200'
            >
              <PremiumDangerTriangleIcon color='#b42318' secondaryColor='#f4aaa5' secondaryOpacity={0.78} className='mt-0.5 h-5 w-5 shrink-0' />
              <span className='min-w-0 flex-1'>{error}</span>
              <button
                type='button'
                className='flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-red-600 hover:bg-red-100'
                aria-label='Закрыть сообщение об ошибке'
                onClick={() => setError('')}
              >
                <X className='h-4 w-4' />
              </button>
            </div>
          )}

          {message && (
            <div className='employee-material-toast fixed inset-x-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-[488px] items-center gap-2.5 rounded-2xl bg-white px-4 py-3 text-sm font-extrabold text-slate-950 shadow-2xl ring-1 ring-green-200'>
              <span className='flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-green-50 text-green-700 ring-1 ring-green-100'>
                <PremiumCheckCircleIcon color='#278f18' secondaryColor='#b7e9ac' secondaryOpacity={1} className='h-4 w-4' />
              </span>
              <span className='min-w-0 flex-1'>{message}</span>
            </div>
          )}

          {vacationEditorOpen && (
            <div
              className='employee-workday-sheet-overlay fixed inset-0 z-[60] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px]'
              role='dialog'
              aria-modal='true'
              aria-label={editingVacation ? 'Изменить отпуск' : 'Отметить отпуск'}
              onClick={(event) => {
                if (event.target === event.currentTarget && !isSaving) setVacationEditorOpen(false);
              }}
            >
              <div className='employee-material-sheet w-full max-w-[520px] overflow-y-auto rounded-t-[28px] px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5'>
                <BottomSheetDragHandle onDismiss={() => setVacationEditorOpen(false)} disabled={isSaving} />
                <div className='flex items-center justify-between gap-3'>
                  <p className='text-xs font-black uppercase tracking-[0.14em] text-slate-600'>График</p>
                  <button type='button' className='flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100' aria-label='Закрыть без изменений' disabled={isSaving} onClick={() => setVacationEditorOpen(false)}>
                    <X className='h-5 w-5' />
                  </button>
                </div>
                <h2 className='mt-2 text-2xl font-black leading-tight text-slate-950'>{editingVacation ? 'Изменить отпуск' : 'Отметить отпуск'}</h2>
                <p className='mt-2 text-sm font-semibold leading-relaxed text-slate-600'>Коллеги увидят только период отпуска — без личных причин.</p>
                <div className='mt-5 grid grid-cols-2 gap-2'>
                  <label className='employee-material-form grid gap-1.5 rounded-xl p-3'>
                    <span className='text-[11px] font-black uppercase tracking-[0.08em] text-slate-500'>Начало</span>
                    <input type='date' min={today} value={vacationFrom} onChange={(event) => {
                      setVacationFrom(event.target.value);
                      if (event.target.value > vacationTo) setVacationTo(event.target.value);
                    }} className='min-w-0 bg-transparent text-sm font-extrabold text-slate-950 outline-none' />
                  </label>
                  <label className='employee-material-form grid gap-1.5 rounded-xl p-3'>
                    <span className='text-[11px] font-black uppercase tracking-[0.08em] text-slate-500'>Окончание</span>
                    <input type='date' min={vacationFrom || today} value={vacationTo} onChange={(event) => setVacationTo(event.target.value)} className='min-w-0 bg-transparent text-sm font-extrabold text-slate-950 outline-none' />
                  </label>
                </div>
                <Button type='button' className='employee-material-green-action mt-4 h-12 w-full rounded-xl text-sm font-black' disabled={isSaving || !vacationFrom || !vacationTo} onClick={() => void saveVacation()}>
                  {isSaving ? 'Сохраняем…' : 'Сохранить отпуск'}
                </Button>
                {editingVacation && (
                  <Button type='button' className='employee-material-secondary-action mt-2 h-11 w-full rounded-xl text-xs font-extrabold text-red-700' disabled={isSaving} onClick={() => void cancelVacation()}>
                    Убрать отпуск из графика
                  </Button>
                )}
                <Button type='button' className='mt-2 h-10 w-full bg-transparent text-xs font-extrabold text-slate-500 shadow-none hover:bg-slate-100' disabled={isSaving} onClick={() => setVacationEditorOpen(false)}>
                  Отмена
                </Button>
              </div>
            </div>
          )}

          {weekSheetOpen && !editingScheduleDate && !pendingScheduleChange && (
            <EmployeeWeekScheduleSheet
              key={weekDays.map((day) => `${day.date}:${day.status ?? ''}`).join('|')}
              days={weekDays}
              through={weekThrough}
              lastWeek={weekLastWeek}
              saving={weekSheetSaving}
              error={weekSheetError}
              coverageWarning={weekCoverageWarning}
              onSave={(draft) => void saveWeekSheet(draft)}
              onClose={() => { setWeekSheetOpen(false); setWeekSheetError(''); }}
              onOpenMonth={openMonthFromWeekSheet}
            />
          )}

          {pushAskOpen && (
            <div className='employee-workday-sheet-overlay fixed inset-0 z-[60] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px]' role='dialog' aria-modal='true' aria-label='Включите уведомления'
              onClick={(event) => { if (event.target === event.currentTarget) closePushAsk(); }}>
              <div className='employee-material-sheet w-full max-w-[520px] rounded-t-[28px] px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5'>
                <BottomSheetDragHandle onDismiss={() => closePushAsk()} />
                <div className='flex items-center justify-between gap-3'>
                  <p className='text-xs font-black uppercase tracking-[0.14em] text-slate-600'>Уведомления</p>
                  <button type='button' className='flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100' aria-label='Не сейчас' onClick={() => closePushAsk()}>
                    <X className='h-5 w-5' />
                  </button>
                </div>
                <h2 className='mt-2 text-2xl font-black leading-tight text-slate-950'>Включите уведомления</h2>
                <p className='mt-2 text-sm font-semibold text-slate-600'>Задания и напоминания будут приходить на телефон.</p>
                <ol className='mt-4 space-y-2.5'>
                  <li className='flex items-center gap-3 text-[15px] font-semibold text-slate-900'><span className='flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#f6ece1] text-[13px] font-black text-[#996135]'>1</span>Нажмите «Включить»</li>
                  <li className='flex items-center gap-3 text-[15px] font-semibold text-slate-900'><span className='flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#f6ece1] text-[13px] font-black text-[#996135]'>2</span>iPhone спросит — нажмите «Разрешить»</li>
                </ol>
                <button type='button' className='employee-material-primary-action mt-5 h-12 w-full rounded-xl text-base font-black' onClick={() => { closePushAsk(); appSetupProposal?.enable(); }}>Включить</button>
              </div>
            </div>
          )}

          {editingScheduleDate && !pendingScheduleChange && (
            <div
              className='employee-workday-sheet-overlay fixed inset-0 z-[60] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px]'
              role='dialog'
              aria-modal='true'
              aria-label='Изменить мой день'
              aria-busy={isSaving}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !isSaving) { event.preventDefault(); setEditingScheduleDate(null); }
                if (event.key !== 'Tab') return;
                const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
                const first = buttons[0], last = buttons.at(-1);
                if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
                else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
              }}
              onClick={(event) => {
                if (event.target === event.currentTarget && !isSaving) setEditingScheduleDate(null);
              }}
            >
              <div className='employee-material-sheet w-full max-w-[520px] overflow-y-auto rounded-t-[28px] px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5'>
                <BottomSheetDragHandle onDismiss={() => setEditingScheduleDate(null)} disabled={isSaving} />
                <div className='flex items-center justify-between gap-3'>
                  <p className='text-xs font-black uppercase tracking-[0.14em] text-slate-600'>Изменить мой день</p>
                  <button
                    type='button'
                    className='flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100'
                    aria-label='Закрыть без изменений'
                    autoFocus
                    disabled={isSaving}
                    onClick={() => setEditingScheduleDate(null)}
                  >
                    <X className='h-5 w-5' />
                  </button>
                </div>
                <h2 className='mt-2 text-2xl font-black leading-tight text-slate-950'>{formatDateLabel(editingScheduleDate)}</h2>
                <p className='mt-2 text-sm font-semibold text-slate-600'>Как вы работаете в этот день?</p>
                {error && <p role='alert' className='mt-3 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-900'>{error}</p>}
                <div className='mt-5 grid grid-cols-2 gap-2'>
                  <Button
                    type='button'
                    className={cn(
                      'employee-material-schedule-choice h-14 rounded-xl text-base font-black',
                      ownScheduleByDate.get(editingScheduleDate)?.status === 'working'
                        ? 'is-working'
                        : 'employee-material-secondary-action text-slate-800',
                    )}
                    disabled={isSaving}
                    onClick={() => void updateSchedule(editingScheduleDate, 'working')}
                  >
                    Работаю
                  </Button>
                  <Button
                    type='button'
                    className={cn(
                      'employee-material-schedule-choice h-14 rounded-xl text-base font-black',
                      ownScheduleByDate.get(editingScheduleDate)?.status === 'off'
                        ? 'is-off'
                        : 'employee-material-secondary-action text-slate-800',
                    )}
                    disabled={isSaving}
                    onClick={() => void updateSchedule(editingScheduleDate, 'off')}
                  >
                    Выходной
                  </Button>
                </div>
                {activeTab !== 'schedule' && (
                  <Button
                    type='button'
                    className='mt-2 h-10 w-full gap-2 rounded-xl bg-transparent text-sm font-semibold text-slate-600 shadow-none hover:bg-slate-100 hover:shadow-none'
                    disabled={isSaving}
                    onClick={() => { setEditingScheduleDate(null); setActiveTab('schedule'); }}
                  >
                    <CalendarDays className='h-4 w-4' aria-hidden='true' />
                    Открыть график
                  </Button>
                )}
                <Button
                  type='button'
                  className='employee-material-secondary-action mt-2 h-12 w-full rounded-xl text-sm font-extrabold'
                  disabled={isSaving}
                  onClick={() => setEditingScheduleDate(null)}
                >
                  Отмена
                </Button>
              </div>
            </div>
          )}

          {pendingScheduleChange && (
            <div className='employee-workday-sheet-overlay fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px]' role='dialog' aria-modal='true' aria-label='Изменение графика'>
              <div className='employee-material-sheet w-full max-w-[520px] overflow-y-auto rounded-t-[28px] px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5'>
                <BottomSheetDragHandle onDismiss={() => {
                  setPendingScheduleChange(null);
                  setEditingScheduleDate(null);
                }} disabled={isSaving} />
                <p className='text-xs font-black uppercase tracking-[0.14em] text-amber-700'>Изменение графика</p>
                <h2 className='mt-2 text-2xl font-black leading-tight text-slate-950'>{pendingScheduleChange.copy.title}</h2>
                <div className='employee-material-alert-card mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3'>
                  {pendingScheduleChange.coverage.state === 'reduced' && scheduleNames(
                    getColleagueRows(pendingScheduleChange.date).filter(({ entry }) => entry?.status === 'working'),
                  ) && (
                    <p className='text-sm font-extrabold text-amber-950'>
                      В графике останется {scheduleNames(getColleagueRows(pendingScheduleChange.date).filter(({ entry }) => entry?.status === 'working'))}.
                    </p>
                  )}
                  <p className={cn('text-sm font-semibold leading-relaxed text-amber-900', pendingScheduleChange.coverage.state === 'reduced' && 'mt-1')}>
                    {pendingScheduleChange.copy.body}
                  </p>
                </div>
                <Button
                  type='button'
                  className='employee-material-green-action mt-5 h-14 w-full rounded-xl text-base font-black'
                  disabled={isSaving}
                  onClick={() => void updateSchedule(pendingScheduleChange.date, pendingScheduleChange.status, true)}
                >
                  {pendingScheduleChange.copy.action}
                </Button>
                <Button
                  type='button'
                  className='employee-material-secondary-action mt-2 h-12 w-full rounded-xl text-sm font-extrabold'
                  disabled={isSaving}
                  onClick={() => {
                    setPendingScheduleChange(null);
                    setEditingScheduleDate(null);
                  }}
                >
                  Отмена
                </Button>
              </div>
            </div>
          )}

          {bulkScheduleConfirmOpen && (
            <div className='employee-workday-sheet-overlay fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px]' role='dialog' aria-modal='true' aria-label='Проверка изменения рабочих дней'>
              <div className='employee-material-sheet max-h-[92dvh] w-full max-w-[520px] overflow-y-auto rounded-t-[28px] px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5'>
                <BottomSheetDragHandle onDismiss={() => setBulkScheduleConfirmOpen(false)} disabled={isSaving} />
                <p className='text-xs font-bold uppercase tracking-[0.12em] text-slate-600'>{monthTitle(calendarMonth)}</p>
                <h2 className='mt-2 text-2xl font-black leading-tight text-slate-950'>{bulkHasMixedChanges ? 'Сохранить изменения?' : bulkReducedCount + bulkEmptyCount === 1 ? 'Сохранить выходной?' : 'Сохранить выходные?'}</h2>
                {bulkHasMixedChanges && <p className='mt-3 text-sm text-slate-600' aria-label='Выбранные изменения графика'>К сохранению: <strong>{bulkCounts.workingDays}</strong> раб. · <strong>{bulkCounts.offDays}</strong> вых.</p>}
                <div className='mt-4 space-y-3 text-base leading-relaxed text-slate-700'>
                  {bulkCoverage.filter(({ coverage }) => coverage.state !== 'full').map(({ date, coverage }) => {
                    const rows = getColleagueRows(date);
                    const remainingNames = scheduleNames(rows.filter(({ entry }) => entry?.status === 'working'));
                    const unfilledNames = scheduleNames(rows.filter(({ person, entry }) => !entry && !departmentVacationForDate(date, person.id)));
                    const consequence = remainingNames
                      ? unfilledNames ? `в графике остаётся ${remainingNames}.` : `по графику останется только ${remainingNames}.`
                      : coverage.state === 'reduced' ? 'в графике останется один сотрудник.'
                      : unfilledNames ? 'пока никто не отметил рабочий день в графике.' : 'по графику никто не запланирован.';
                    return <div key={date}>
                      <p><strong>{formatDateLabel(date)}</strong> — {consequence}</p>
                      {unfilledNames && <p className='mt-1 text-sm text-slate-500'>Не отметили график: {unfilledNames}.</p>}
                    </div>;
                  })}
                </div>
                <Button type='button' className='employee-material-green-action mt-5 h-12 w-full rounded-xl text-base font-bold' disabled={isSaving} onClick={() => void saveBulkSchedule()}>
                  {isSaving ? 'Сохраняем…' : bulkHasMixedChanges ? 'Сохранить изменения' : bulkReducedCount + bulkEmptyCount === 1 ? 'Сохранить выходной' : 'Сохранить выходные'}
                </Button>
                <Button type='button' className='employee-material-secondary-action mt-2 h-12 w-full rounded-xl text-sm font-bold' disabled={isSaving} onClick={() => setBulkScheduleConfirmOpen(false)}>
                  Вернуться к выбору
                </Button>
              </div>
            </div>
          )}

          {bulkScheduleExitConfirmOpen && (
            <div className='employee-workday-sheet-overlay fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px]' role='dialog' aria-modal='true' aria-label='Выход из заполнения графика'>
              <div className='employee-material-sheet w-full max-w-[520px] overflow-y-auto rounded-t-[28px] px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5'>
                <BottomSheetDragHandle onDismiss={() => setBulkScheduleExitConfirmOpen(false)} />
                <p className='text-xs font-black uppercase tracking-[0.12em] text-amber-700'>График не сохранён</p>
                <h2 className='mt-2 text-2xl font-black leading-tight text-slate-950'>Выйти без сохранения?</h2>
                <Button
                  type='button'
                  className='employee-material-green-action mt-5 h-14 w-full rounded-xl text-base font-black'
                  onClick={() => setBulkScheduleExitConfirmOpen(false)}
                >
                  Продолжить выбор
                </Button>
                <Button
                  type='button'
                  className='employee-material-secondary-action mt-2 h-12 w-full rounded-xl text-sm font-extrabold'
                  onClick={() => {
                    cancelBulkSchedule();
                  }}
                >
                  Не сохранять
                </Button>
              </div>
            </div>
          )}

          <EmployeeAttentionPanel previousDayAction={appSetupProposal?.finishProposal && activeTab === 'day' && previousWorkDay && !canResolvePreviousKkm ? { title: 'Рабочий день не завершён', dateLabel: formatDateLabel(previousWorkDay.date), startLabel: formatTime(previousWorkDay.startedAt), onOpen: () => setStaleCloseOpen(true) } : undefined} inlineClosingIssueId={showCloseResolution && showKkmConfirmation ? kkmCloseIssue?.id : undefined} onScheduleSaved={() => { void syncScheduleState(); }} onExpenses={setExpenseSnapshot} activeShift={Boolean(activeWorkDay && activeWorkDay.date === today && activeWorkDay.status === 'active')} onClosing={scope => { if (scope === 'encashment' && handoverTask) startHandoverWizard(handoverTask); else if (showKkmConfirmation) { setCloseResolutionPath('photo'); setCloseResolutionOpen(true); } else setCloseBlockedSheetOpen(true); }} view={activeTab === 'payroll' ? 'schedule' : activeTab} onBack={() => setActiveTab('day')} paletteClass={paletteClass} renderHandle={onDismiss => <BottomSheetDragHandle onDismiss={onDismiss} />} />

          {!mobileNavigation && activeTab !== 'payroll' && <EmployeeActionReminder view={activeTab === 'day' && showShiftControl ? 'actual-day' : activeTab} onOpen={() => setActiveTab('day')} />}

          {activeTab === 'payroll' && <PersonalPayrollClient currentMonth={today.slice(0, 7)} paidHistory={payrollPaidHistory} retailPromoParticipant={retailPromoParticipant} embedded onOpenReminder={() => setActiveTab('day')} />}

          {activeTab === 'day' && (
            <div className={cn('pwa-review-day space-y-3', showCloseResolution && 'pwa-review-day-closing', !workDay && !unfinished && 'pwa-day-before-start')}>

              {!workDay && !unfinished && <section className='pwa-composition-only pwa-composition-start' style={{ display: 'none' }} aria-labelledby='pwa-composition-start-title'>
                <div className='pwa-composition-start-body'>
                  <div><h2 id='pwa-composition-start-title'>{needsWorkdayEndReminder(user) || usesRetailCashHandover(user) ? 'Начать рабочий день' : 'Начать смену'}</h2><p id='pwa-start-qr-hint'>{usesWorkdayQrPhotoFallback(user) ? 'Сфотографируйте' : 'Отсканируйте'} <span className='whitespace-nowrap'>QR-код</span> {user.department === 'procurement' ? 'отдела закупок' : 'в магазине'}.</p></div>
                  <svg className='pwa-start-qr-scanner' width={48} height={48} viewBox='0 0 32 32' fill='none' aria-hidden='true'>
                    <path d='M3 10V5a2 2 0 0 1 2-2h5M22 3h5a2 2 0 0 1 2 2v5M29 22v5a2 2 0 0 1-2 2h-5M10 29H5a2 2 0 0 1-2-2v-5' stroke='currentColor' strokeWidth={1.8} strokeLinecap='round' />
                    <QrCode x={6} y={6} width={20} height={20} stroke='#794b30' strokeWidth={1.7} />
                    <path className='pwa-qr-scan-line' d='M5 16h22' stroke='currentColor' strokeWidth={2} strokeLinecap='round' />
                  </svg>
                </div>
                <div className='pwa-start-card-footer' aria-hidden='true'><span>Открыть камеру</span><ChevronRight size={20} strokeWidth={1.8} /></div>
                <button type='button' aria-labelledby='pwa-composition-start-title' aria-describedby='pwa-start-qr-hint' onClick={openQrStart} disabled={isSaving || Boolean(unfinished)} className='pwa-start-card-action' />
              </section>}
              {!workDay && !unfinished && (
                <Card className='pwa-studio-start space-y-3 p-4'>
                  <p className='employee-material-greeting text-[17px] font-semibold leading-6 text-slate-800'>
                    {greetingForMoscowTime(displayNow)}, {schedulePersonName(user.name)}
                  </p>
                  <div className='pwa-studio-start-status flex items-start gap-3'>
                    <span className='employee-material-start-clock mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center text-[#263b5c]'>
                      <Clock3 className='h-7 w-7' strokeWidth={1.9} />
                    </span>
                    <div className='min-w-0'>
                      <h2 className='pwa-studio-hide text-xl font-black leading-tight text-slate-950'>Рабочий день не начат</h2>
                      <span role='heading' aria-level={2} className='pwa-studio-only pwa-studio-title' style={{ display: 'none' }}>Начните рабочий день</span>
                      <span className='pwa-studio-only pwa-studio-start-badge' style={{ display: 'none' }}>QR-код находится в магазине.</span>
                      <p className='pwa-studio-hide mt-1 text-sm font-semibold leading-snug text-slate-500'>
                        Отсканируйте QR-код в магазине.
                      </p>
                    </div>
                  </div>
                  <Button
                    type='button'
                    className='pwa-studio-qr-action employee-material-green-action h-14 w-full rounded-xl text-base font-black'
                    onClick={openQrStart}
                    disabled={isSaving || Boolean(unfinished)}
                  >
                    <ScanQrCode className='employee-material-brand-action-icon mr-2 h-7 w-7' strokeWidth={2.35} aria-hidden='true' />
                    <span className='pwa-studio-hide'>Сканировать QR</span>
                    <span className='pwa-studio-only pwa-studio-qr-copy' style={{ display: 'none' }}><strong>Сканировать QR-код</strong></span>
                    <ChevronRight className='pwa-studio-only h-5 w-5' style={{ display: 'none' }} aria-hidden='true' />
                  </Button>
                  {unfinished && (
                    <p className='text-xs font-bold text-amber-700'>Сначала закройте предыдущий рабочий день.</p>
                  )}
                </Card>
              )}

              {activeWorkDay && canShiftMenu && !shiftPromptDismissed && !showCloseResolution && (() => {
                // Only when the colleague has finished early: lingering at work alone is not a reason to ask.
                const hint = mineHint;
                if (!hint || (shiftEnd !== null && shiftEnd !== undefined && getMoscowMinutes(displayNow) >= shiftEnd)) return null;
                const target = { code: hint.toShiftCode, endMinutes: hint.endMinutes };
                const title = `Остаться до ${minutesToTime(target.endMinutes)}?`;
                const caption = `${hint.colleagueName}: смена завершена, вы одни на смене`;
                return (
                  <aside role='status' className='mb-2 flex min-h-[64px] items-center rounded-[22px] border border-[#e8d9c9] bg-[#fffaf4] pr-2'>
                    <button type='button' className='flex min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 text-left' onClick={() => { setMineShiftError(''); setMineShiftOptions(liveShiftOptions); setMineShiftPick(target.code); setMineShiftOpen(true); }}>
                      <span className='flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#f3e6dc] text-[#945e3b]'><Clock3 className='h-5 w-5' aria-hidden='true' /></span>
                      <span className='min-w-0 flex-1'><span className='block text-[15px] font-extrabold leading-tight text-slate-950'>{title}</span><span className='mt-0.5 block text-[13px] font-medium leading-snug text-slate-500'>{caption}</span></span>
                    </button>
                    <button type='button' aria-label='Скрыть' title='Скрыть' onClick={() => setShiftPromptDismissed(true)} className='flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-500'><X className='h-4 w-4' aria-hidden='true' /></button>
                  </aside>
                );
              })()}

              {activeWorkDay && (
                <div className='pwa-review-shift grid gap-1.5'>
                  <div className='pwa-studio-hide employee-material-status-strip flex items-center gap-2 rounded-full px-3 py-2 text-sm font-extrabold text-green-900'>
                    <span className='employee-material-status-strip-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-green-700 ring-1 ring-green-100'>
                      <PremiumClockIcon color='#278f18' secondaryColor='#b7e9ac' secondaryOpacity={1} className='h-5 w-5' />
                    </span>
                    <span className='pwa-shift-heading min-w-0 truncate'><span className='pwa-review-shift-title'>Рабочий день</span><span className='pwa-review-shift-time'><span className='pwa-studio-hide'> · </span>{workDay?.shiftLabel}<span className='pwa-studio-hide'> · {activeElapsedLabel}</span></span></span>
                  </div>
                  <div className='pwa-workday-summary-shell'>
                    <div className={cn('pwa-studio-only pwa-workday-summary', canShiftMenu && 'cursor-pointer')} style={{ display: 'none' }} {...(canShiftMenu ? { role: 'button', tabIndex: 0, 'aria-label': 'Моя смена: изменить время или завершить раньше', onClick: () => void openMineShift(), onKeyDown: (event: React.KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void openMineShift(); } } } : {})}>
                      <div className='pwa-workday-summary-top'>
                        <strong><span className='pwa-on-shift-dot' aria-hidden='true' />{conciseAttendanceSummary ? 'На работе' : needsWorkdayEndReminder(user) || retailCashMode ? 'Рабочий день начат' : 'На смене'}</strong>
                        <span className='pwa-workday-summary-timer' aria-label={`${needsWorkdayEndReminder(user) ? 'Рабочий день' : 'В смене'} ${activeElapsedLabel}`}>{activeElapsedLabel}</span>
                      </div>
                      <div className='pwa-workday-summary-facts'>
                        <span>Начало {formatTime(workDay!.startedAt)}{!conciseAttendanceSummary && !retailCashMode && <> · {shiftEnd !== null && shiftEnd !== undefined ? `до ${minutesToTime(shiftEnd)}` : workDay?.shiftLabel}</>}</span>
                        {canShiftMenu && <span className='-mr-2 flex h-9 w-9 items-center justify-center rounded-full text-[#6f655b]' aria-hidden='true'><MoreHorizontal className='h-5 w-5' /></span>}
                      </div>
                    </div>
                  </div>
                  {Boolean(workDay?.lateMinutes) && <div className='pwa-studio-only' style={{ display: 'none' }}><strong className='pwa-late-status'><Clock3 size={14} aria-hidden='true' />Опоздание · {workDay!.lateMinutes} мин</strong></div>}
                  {needsLateArrivalReason && (
                    <button
                      type='button'
                      className='mx-auto w-fit px-2 py-1 text-xs font-extrabold text-amber-700 underline decoration-amber-300 underline-offset-4'
                      onClick={() => { setDeviationReason(''); setDeviationComment(''); setDeviationSheetKind('late_arrival'); }}
                    >
                      Указать причину опоздания
                    </button>
                  )}
                  {earlyFinishDeviation && (
                    <p className='rounded-xl bg-green-50 px-3 py-2 text-center text-xs font-extrabold text-green-800 ring-1 ring-green-100'>Завершение смены раньше времени{earlyFinishDeviation.requestedEndMinutes !== null ? ` · ${plannedTimeLabel(earlyFinishDeviation.requestedEndMinutes)}` : ''}</p>
                  )}
                </div>
              )}

              {closingWorkDay && showCloseResolution && (
                <Card id='pwa-current-action' className='space-y-3 rounded-[24px] border-amber-200 bg-white p-4'>
                  {showKkmConfirmation && handoverTask ? <>
                    {canResolvePreviousKkm && <p className='text-xs font-semibold text-slate-500'>Смена за {formatDateLabel(previousWorkDay!.date)}</p>}
                    <h2 className='text-xl font-black text-slate-950'>{kkmFinishPending?'Завершить рабочий день':'Чек закрытия смены'}</h2>
                    <p className='text-sm font-semibold leading-snug text-slate-600'>{kkmFinishPending?'Подтверждение сохранено. Осталось завершить рабочий день.':'Касса печатает бумажный чек после закрытия смены. Сфотографируйте его целиком.'}</p>
                    {kkmFinishPending || error && hasClosingReceipt ? <Button type='button' className='employee-material-primary-action min-h-12 w-full font-extrabold' disabled={isSaving} onClick={()=>void confirmKkmClose(handoverTask,null,savedKkmConfirmation?.method??'photo',true)}>{isSaving?'Завершаем день…':'Завершить день'}</Button> : <label className='employee-material-primary-action flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl px-4 text-sm font-extrabold'>
                      <span className='flex items-center gap-2.5'><Camera className='h-5 w-5 shrink-0' />{isSaving && kkmConfirmationSavingMethod==='photo' ? photoSavingLabel(uploadProgress) : 'Сфотографировать чек'}</span><ChevronRight className='h-4 w-4 shrink-0 opacity-70' aria-hidden='true' />
                      <input type='file' accept='image/*' capture='environment' className='sr-only' disabled={isSaving} onChange={event=>{const file=event.target.files?.[0]??null;event.currentTarget.value='';void confirmKkmClose(handoverTask,file);}} />
                    </label>}
                    {!kkmFinishPending && <button type='button' className='employee-material-secondary-action flex min-h-12 w-full items-center justify-between rounded-xl px-4 text-left text-sm font-semibold' disabled={isSaving} onClick={()=>void confirmKkmClose(handoverTask,null,'not_printed')}><span>{isSaving && kkmConfirmationSavingMethod==='not_printed'?'Завершаем день…':'Чек не распечатался'}</span><ChevronRight className='h-4 w-4 shrink-0 text-slate-500' aria-hidden='true' /></button>}
                    {error && <p role='alert' className='text-sm font-semibold text-red-800'>{error}</p>}
                    {attentionCount>0 && <Button type='button' className='employee-material-secondary-action min-h-12 w-full text-sm font-extrabold' onClick={()=>setCloseBlockedSheetOpen(true)}>Другие задачи ({attentionCount})</Button>}
                  </> : <>
                  <h2 className='text-xl font-black text-slate-950'>Сдать смену</h2>
                  <div className='rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-3' role='status'>
                    <p className='text-base font-black text-amber-950'>Смена не закрыта</p>
                    <p className='mt-1 text-sm font-semibold leading-snug text-amber-900'>
                      {currentCloseExceptionStatus === 'pending'
                        ? 'Ожидает согласования.'
                        : currentCloseExceptionStatus === 'approved'
                          ? 'Закрытие разрешено. Завершаем смену…'
                          : currentCloseExceptionStatus === 'rejected'
                            ? 'Завершение не согласовано. Исправьте ошибку.'
                            : kkmCloseIssue
                              ? 'Закрытие кассы не подтверждено. Закройте смену на ККМ. Если чек уже есть — приложите фото.'
                              : 'Исправьте чек или запросите закрытие смены.'}
                    </p>
                    {currentCloseExceptionStatus === 'rejected' && closeExceptionRequestState?.decisionComment && <p className='mt-2 text-sm font-semibold text-amber-950'>{closeExceptionRequestState.decisionComment}</p>}
                  </div>
                  <Button type='button' className='employee-material-primary-action min-h-12 w-full text-sm font-extrabold' disabled={isSaving || currentCloseExceptionStatus === 'approved'} onClick={() => {
                    if (kkmCloseIssue) { setCloseResolutionPath('photo'); setCloseResolutionOpen(true); }
                    else setCloseBlockedSheetOpen(true);
                  }}>{kkmCloseIssue ? 'Проверить закрытие кассы' : currentCloseExceptionStatus === 'pending' ? 'Посмотреть задачи' : 'Продолжить сдачу смены'}</Button>
                  {kkmCloseIssue && attentionCount > 0 && <Button type='button' className='employee-material-secondary-action min-h-12 w-full text-sm font-extrabold' onClick={() => setCloseBlockedSheetOpen(true)}>Другие задачи ({attentionCount})</Button>}
                  </>}
                </Card>
              )}

              {activeWorkDay && !hasPreviousWorkday && !showShiftControl && !showCloseResolution && !shiftControlEnabled && (
                appSetupProposal?.finishProposal ? <EmployeeFinishDayCard id='pwa-workday-end'
                  animate={workdayVisible && activeTab === 'day' && (getMoscowMinutes(displayNow) >= ATTENDANCE_END_MINUTES || appSetupProposal.eveningPreview === true)}
                  disabled={isSaving} label={isSaving ? 'Сохранение…' : 'Отметить уход'} onClick={finishWorkDay} /> : <Card id='pwa-workday-end' tabIndex={-1} className='space-y-3 border-green-100 bg-white p-4'>
                  <div className='flex items-start gap-3'>
                    <span className='employee-material-heading-icon employee-material-accent-icon employee-material-status-icon employee-material-state-marker employee-material-state-marker-success h-11 w-11 shrink-0 rounded-xl text-green-700'><PremiumClockIcon color='#278f18' secondaryColor='#b7e9ac' secondaryOpacity={1} className='h-8 w-8' /></span>
                    <div className='min-w-0'>
                      <h2 className='text-lg font-black leading-tight text-slate-950'>Отметка рабочего дня</h2>
                      <p className='mt-1 text-sm font-semibold leading-snug text-slate-500'>Для вашей роли сегодня нужен только старт и конец рабочего дня.</p>
                    </div>
                  </div>
                  <Button
                    type='button'
                    className='h-12 w-full rounded-xl text-sm font-black bg-slate-950 hover:bg-slate-800'
                    onClick={finishWorkDay}
                    disabled={isSaving}
                  >
                    Завершить рабочий день
                  </Button>
                </Card>
              )}

              {isCompleted && (
                <Card className='flex items-center gap-3 p-3.5'>
                  <span className='employee-material-state-marker employee-material-state-marker-success flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-green-700'>
                    <PremiumCheckCircleIcon color='#278f18' secondaryColor='#b7e9ac' secondaryOpacity={1} className='h-7 w-7' />
                  </span>
                  <div className='min-w-0'>
                    <p className='text-sm font-black text-slate-950'>{needsWorkdayEndReminder(user) || retailCashMode ? 'Рабочий день завершён' : 'Смена завершена'}</p>
                    {workDay?.endedAt && <p className='pwa-shift-summary mt-1 text-lg font-extrabold text-slate-950'>{formatTime(workDay.startedAt)}–{formatTime(workDay.endedAt)} <span className='text-xs font-medium text-slate-600'>· фактическое время</span></p>}
                    {Boolean(workDay?.lateMinutes) && <p className='mt-1 text-xs font-semibold text-amber-700'>Опоздание · {workDay!.lateMinutes} мин</p>}
                    {retailCashMode && workDay ? <RetailCashHandoverCard workDayId={workDay.id} completed request={request} onFinished={()=>void syncCurrentWorkdayState(true)} /> : closedWithoutEncashment ? (
                      <p className='mt-1 text-sm font-semibold text-slate-700'>Без инкассации · согласовано</p>
                    ) : kkmOneCNotOpened ? <p className='mt-0.5 text-xs font-extrabold text-slate-600'>Кассу сегодня не открывали · проверка продолжается</p> : kkmNotOpened ? <p className='mt-0.5 text-xs font-extrabold text-slate-600'>Проверено: кассу сегодня не открывали</p> : kkmClosureConfirmed ? <p className='mt-0.5 text-xs font-extrabold text-green-700'>Закрытие кассы подтверждено</p> : kkmCloseConfirmation(handoverTask?.handoverData) ? <p className='mt-0.5 text-xs font-extrabold text-green-700'>{kkmCloseConfirmation(handoverTask?.handoverData)?.method==='photo'?'Чек сохранён · проверяем закрытие кассы':'Закрытие кассы проверяется'}</p> : null}
                  </div>
                </Card>
              )}



              {retailCashMode && showShiftControl && !kkmCloseIssue && !showCloseResolution && handoverTask && renderShiftTaskAction(handoverTask,true)}
              {showShiftControl && !retailCashMode && !kkmCloseIssue && !showCloseResolution && (
                <Card id='pwa-current-action' tabIndex={-1} className='pwa-review-task space-y-3 rounded-[24px] bg-white p-4'>
                  {!activeHandoverTask && cashEncashmentExceptionRequestState?.status !== 'pending' && <div className='pwa-studio-only pwa-checklist-heading' style={{ display: 'none' }}>
                    <div><h2>{retailCashMode ? 'Завершение дня' : 'Чек-лист смены'}</h2><span>{visibleShiftControlTasks.length - remainingShiftControlCount}/{visibleShiftControlTasks.length}</span></div>
                    <div className='pwa-checklist-track' aria-hidden='true'><span style={{ width: `${visibleShiftControlTasks.length ? (visibleShiftControlTasks.length - remainingShiftControlCount) / visibleShiftControlTasks.length * 100 : 0}%` }} /></div>
                  </div>}
                  <div className={!activeHandoverTask && cashEncashmentExceptionRequestState?.status !== 'pending' ? 'pwa-studio-hide' : undefined}>
                    <div>
                      <h2 className='text-xl font-black text-slate-950'>
                        {primaryShiftControlTask?.category === 'handover' || activeHandoverTask ? 'Сдать смену' : actionableShiftControlTask ? 'Сейчас нужно' : 'Следующая проверка'}
                      </h2>
                      <p className='mt-0.5 text-xs font-bold text-slate-500'>
                        {cashEncashmentExceptionRequestState?.status === 'pending' && primaryShiftControlTask?.category === 'handover' ? 'Смена пока открыта' : activeHandoverTask ? `Сдача смены · шаг ${handoverStep + 1} из ${handoverSteps.length}` : remainingTasksLabel(remainingShiftControlCount)}
                      </p>
                    </div>
                  </div>

                  {activeHandoverTask ? null : (
                    <div className={cn('employee-material-focus rounded-2xl border-l-4 px-3.5 py-3 ring-1', actionableShiftControlTask ? 'employee-material-focus-current border-green-500 bg-white ring-green-200 shadow-sm' : 'employee-material-focus-upcoming border-transparent bg-slate-50 ring-slate-200')}>
                      {cashEncashmentExceptionRequestState?.status === 'pending' && primaryShiftControlTask?.category === 'handover' ? (
                        <>
                          <p className='text-sm font-semibold text-slate-700'>Запрос по инкассации отправлен.</p>
                          {inspectedShiftControlTask && renderShiftTaskAction(inspectedShiftControlTask, true)}
                        </>
                      ) : <>
                      {!retailCashMode && <>
                      <div className='flex items-center gap-2'>
                        {primaryShiftControlTask && (() => {
                          const Icon = shiftTaskIcon(primaryShiftControlTask);
                          return (
                            <span className={cn('employee-material-icon employee-material-task-glyph flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ring-1', shiftTaskIconClass(primaryShiftControlTask.category))}>
                              <Icon className='h-7 w-7' strokeWidth={1.9} />
                            </span>
                          );
                        })()}
                        <p className='min-w-0 text-lg font-black leading-tight text-slate-950'>
                          {primaryShiftControlTask ? retailCashMode ? 'Закончили работу?' : shiftTaskTitle(primaryShiftControlTask) : 'Все задачи выполнены'}
                        </p>
                      </div>
                      {primaryShiftControlTask && (
                        <div className={cn('mt-2 flex items-center', retailCashMode && 'pb-6')}>
                          <span className='text-xs font-bold text-slate-500'>{retailCashMode ? 'Перед уходом укажите, сколько наличных в кассе.' : earlyFinishDeviation ? 'Выполните сейчас для сдачи смены' : primaryTaskTimingLabel(primaryShiftControlTask, displayNow)}</span>
                        </div>
                      )}
                      </>}
                      {inspectedShiftControlTask && renderShiftTaskAction(inspectedShiftControlTask, true)}
                      </>}
                    </div>
                  )}

                  {!activeHandoverTask && otherShiftControlTaskCount > 0 && (
                    <Button
                      type='button'
                      className='employee-material-secondary-action h-10 w-full gap-2 text-xs font-extrabold'
                      onClick={() => setShowFullShiftPlan((current) => !current)}
                      aria-expanded={showFullShiftPlan}
                    >
                      {showFullShiftPlan ? 'Скрыть задачи' : `Остальные задачи (${otherShiftControlTaskCount})`}
                      <ChevronDown className={cn('h-4 w-4 transition-transform', showFullShiftPlan && 'rotate-180')} aria-hidden='true' />
                    </Button>
                  )}

                  {!activeHandoverTask && showFullShiftPlan && (
                    <div className='pwa-review-plan grid gap-2' onPointerDownCapture={() => setShiftPlanInteraction((value) => value + 1)} onKeyDownCapture={() => setShiftPlanInteraction((value) => value + 1)}>
                      {visibleShiftControlTasks.filter((task) => task.id !== primaryShiftControlTask?.id).map((task) => {
                      const uiStatus = shiftTaskStatus(task, displayNow);
                      const Icon = shiftTaskIcon(task);
                      return (
                        <div key={task.id} className={cn('flex gap-2 rounded-lg bg-slate-50 px-2.5 py-2 text-slate-600 ring-1 ring-slate-200/80', uiStatus === 'done' && 'opacity-75')}>
                          <div className={cn('employee-material-icon employee-material-task-glyph mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', shiftTaskIconClass(task.category))}>
                            {uiStatus === 'done' ? <PremiumCheckCircleIcon color='#278f18' secondaryColor='#b7e9ac' secondaryOpacity={1} className='h-4 w-4' /> : <Icon className='h-4 w-4' strokeWidth={1.9} />}
                          </div>
                          <div className='min-w-0 flex-1'>
                            <div className='flex items-start justify-between gap-2'>
                              <div className='min-w-0'>
                                <p className='text-sm font-extrabold leading-tight text-slate-700'>{shiftTaskTitle(task)}</p>
                                <p className='mt-1 text-xs font-bold text-slate-500'>{earlyFinishDeviation && uiStatus !== 'done' ? 'После предыдущего шага' : `План: ${plannedTimeLabel(task.plannedTimeMinutes)}`}</p>
                              </div>
                              <Badge className='shrink-0 bg-white px-2 py-0.5 text-[11px] text-slate-500 ring-1 ring-slate-200'>
                                {shiftTaskStatusLabel(uiStatus)}
                              </Badge>
                            </div>
                            {uiStatus === 'done' && editingShiftTaskId !== task.id
                              ? renderShiftTaskAnswer(task, true)
                              : task.id === actionableShiftControlTask?.id
                                ? null
                                : renderShiftTaskAction(task)}
                          </div>
                        </div>
                      );
                      })}
                    </div>
                  )}
                </Card>
              )}

              {canUseCashOperations && activeWorkDay && !activeHandoverTask && (
                <Card className='pwa-review-cash space-y-2.5 bg-white/80 p-3.5'>
                  <div className='flex items-start justify-between gap-3'>
                    <div>
                      <h2 className='text-base font-extrabold text-slate-950'>Инкассация</h2>
                      <p className='mt-0.5 text-xs font-semibold leading-snug text-slate-500'>Если перекладываете деньги из кассы</p>
                      <p className='mt-0.5 text-xs font-bold text-slate-500'>
                        {cashOperationsState.length} операций · {formatCashOperationAmount(cashOperationTotal)}
                      </p>
                    </div>
                    <span className='employee-material-heading-icon employee-material-accent-icon h-11 w-11 shrink-0'>
                      <HandCoins className='h-7 w-7' color='var(--portal-brand-strong)' strokeWidth={1.9} aria-hidden='true' />
                    </span>
                  </div>

                  <div className={cn('grid gap-2', user.department === 'retail' ? 'grid-cols-2' : 'grid-cols-1')}>
                    {user.department === 'retail' && (
                      <Button
                        type='button'
                        className='employee-material-secondary-action h-9 px-2 text-xs font-extrabold'
                        onClick={() => openCashOperation('phone_reserve')}
                        disabled={!workDay || isSaving}
                      >
                        <Banknote className='pwa-studio-only h-7 w-7' style={{ display: 'none' }} aria-hidden='true' />
                        Пополнить резерв
                        <ChevronRight className='pwa-cash-action-arrow h-4 w-4 shrink-0' aria-hidden='true' />
                      </Button>
                    )}
                    <Button
                      type='button'
                      className='employee-material-secondary-action h-9 px-2 text-xs font-extrabold'
                      onClick={() => openCashOperation('deposit_safe')}
                      disabled={!workDay || isSaving}
                    >
                      <Vault className='pwa-studio-only h-7 w-7' style={{ display: 'none' }} aria-hidden='true' />
                      В депозитный сейф
                      <ChevronRight className='pwa-cash-action-arrow h-4 w-4 shrink-0' aria-hidden='true' />
                    </Button>
                  </div>

                  {!workDay && (
                    <p className='rounded-lg bg-slate-50 px-2.5 py-2 text-xs font-bold text-slate-500 ring-1 ring-slate-200/80'>
                      Сначала начните рабочий день.
                    </p>
                  )}

                  {cashOperationDraft.direction && typeof document !== 'undefined' && createPortal(
                    <div className={cn('portal-neutral-design employee-material-ui employee-workday-sheet-overlay fixed inset-0 z-[115] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px] md:items-center md:p-6', paletteClass)} role='dialog' aria-modal='true' aria-labelledby='cash-operation-sheet-title'>
                    <div className='employee-material-sheet flex max-h-[90dvh] w-full max-w-[520px] flex-col overflow-hidden rounded-t-[28px] bg-white shadow-2xl md:max-h-[calc(100dvh-3rem)] md:rounded-[28px]'>
                    <div className='shrink-0 px-5 pt-4'>
                      <BottomSheetDragHandle onDismiss={() => resetCashOperationDraft()} disabled={isSaving} />
                      <div className='flex items-start justify-between gap-3'>
                        <h2 id='cash-operation-sheet-title' className='text-xl font-black leading-tight text-slate-950'>{cashOperationDraft.direction === 'phone_reserve' ? 'Пополнить резерв' : 'В депозитный сейф'}</h2>
                        <button type='button' onClick={() => resetCashOperationDraft()} disabled={isSaving} className='employee-material-sheet-close flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600' aria-label='Закрыть'><X className='h-5 w-5' /></button>
                      </div>
                    </div>
                    <div
                      className='employee-material-form grid gap-3 overflow-y-auto px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-4'
                      onFocusCapture={() => setCashFormFocused(true)}
                      onBlurCapture={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget)) setCashFormFocused(false);
                      }}
                    >
                      {error && <p role='alert' className='rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-800'>{error}</p>}
                      {cashStorageUnavailable && !cashDuplicateItem && <p role='status' className='employee-material-alert-card rounded-xl px-3 py-2 text-xs font-semibold'>Память телефона недоступна. После снимка дождитесь подтверждения фото — затем кладите деньги в сейф.</p>}
                      {cashDuplicateItem?.duplicateOf ? <div className='grid gap-3'>
                        <p className='text-sm font-bold text-slate-900'>{cashDuplicateItem.duplicateOf.amount === parseMoneyInput(cashDuplicateItem.amount) ? 'Такая инкассация уже есть' : 'Есть другая инкассация'}</p>
                        <div className='rounded-xl bg-slate-50 px-3 py-3'>
                          <b>{formatCashOperationAmount(cashDuplicateItem.duplicateOf.amount)}</b>
                          <p className='mt-1 text-xs text-slate-600'>{cashOperationDirectionLabel(cashDuplicateItem.duplicateOf.direction as CashOperation['direction'])} · {formatTime(cashDuplicateItem.duplicateOf.createdAt)}</p>
                        </div>
                        {cashDuplicateItem.duplicateOf.amount !== parseMoneyInput(cashDuplicateItem.amount) && <p className='text-sm font-bold text-slate-900'>Вы отправляете {formatCashOperationAmount(Number(cashDuplicateItem.amount.replace(',', '.')))}</p>}
                        <p className='text-sm text-slate-600'>Это та же передача денег или вы передали ещё одну сумму?</p>
                        <Button type='button' disabled={isSaving} onClick={() => void resolveCashDuplicate(true)}>Это та же инкассация</Button>
                        <Button type='button' disabled={isSaving} className='employee-material-secondary-action' onClick={() => void resolveCashDuplicate(false)}>{isSaving ? cashPhotoUploaded ? 'Проводим инкассацию…' : photoSavingLabel(uploadProgress) : 'Деньги переданы ещё раз'}</Button>
                      </div> : <>
                      <label className='grid gap-1 text-xs font-extrabold text-slate-700'>
                        Сумма
                        <input
                          type='number'
                          inputMode='decimal'
                          min='0'
                          step='0.01'
                          value={cashOperationDraft.amount}
                          onChange={(event) => setCashOperationDraft((current) => ({ ...current, amount: event.target.value }))}
                          className='h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold outline-none focus:border-primary focus:ring-2 focus:ring-primary/20'
                          placeholder='0'
                        />
                      </label>
                      <label className='grid gap-1 text-xs font-extrabold text-slate-700'>
                        Комментарий
                        <textarea
                          value={cashOperationDraft.comment}
                          onChange={(event) => setCashOperationDraft((current) => ({ ...current, comment: event.target.value }))}
                          className='min-h-14 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold outline-none focus:border-primary focus:ring-2 focus:ring-primary/20'
                          placeholder='Необязательно'
                        />
                      </label>
                      <label
                        className={cn(
                          'flex min-h-10 items-center justify-center rounded-lg px-3 text-sm font-extrabold shadow-sm',
                          parseMoneyInput(cashOperationDraft.amount) === null || isSaving
                            ? 'cursor-not-allowed bg-slate-200 text-slate-400'
                            : 'cursor-pointer bg-[#111821] text-white',
                        )}
                      >
                        {isSaving ? cashPhotoUploaded ? 'Фото загружено · проводим инкассацию…' : photoSavingLabel(uploadProgress) : 'Сделать фото и отправить'}
                        <input
                          type='file'
                          ref={cashPhotoInputRef}
                          accept={CASH_PHOTO_ACCEPT}
                          capture='environment'
                          className='sr-only'
                          disabled={parseMoneyInput(cashOperationDraft.amount) === null || isSaving}
                          onClick={() => { cashPhotoPickerActiveRef.current = true; }}
                          onChange={(event) => {
                            const file = event.target.files?.[0] ?? null;
                            event.currentTarget.value = '';
                            handleCashPhotoPickerReturn(file);
                          }}
                        />
                      </label>
                      </>}
                    </div>
                    </div>
                    </div>, document.body)}

                  {cashOperationsState.length > 0 && (
                    <div className='grid gap-1.5'>
                      {cashOperationsState.map((operation) => (
                        <CashOperationStatusRow key={operation.id}
                          title={formatCashOperationAmount(operation.amount)+' '+cashOperationDirectionLabel(operation.direction)}
                          detail={formatTime(operation.createdAt)+(operation.photoExpectedSha256 && !operation.photoPath ? ' · Фото ожидает отправки' : '')}
                          done={operation.status==='posted_1c_pair'||operation.status==='resolved_manual'}
                          status={operation.status=== 'posted_1c_pair'
                              ? 'Проведено в 1С'
                              : operation.status === 'resolved_manual'
                                ? 'Подтверждено'
                              : operation.status === 'one_c_error'
                                ? 'Передано на проверку'
                                : operation.status === 'pending_1c' || operation.status === 'retrying_1c' ? 'Оформляется в 1С' : 'Обрабатывается'} />
                      ))}
                    </div>
                  )}
                </Card>
              )}


              {colleagueUsers.length > 0 && !workDay && !unfinished && (
                <button type='button' className='pwa-studio-only pwa-prestart-team' style={{ display: 'none' }} aria-expanded={prestartColleaguesOpen} aria-controls='pwa-colleagues-today' onClick={() => setPrestartColleaguesOpen((open) => !open)}>
                  <ColleaguesGlyph />
                  <span className='pwa-prestart-team-copy'><strong>Коллеги сегодня</strong><small>Работают: {workingColleagues.length} · Ожидаются: {scheduledColleagues.length}</small></span>
                  <ChevronRight className={cn('h-5 w-5', prestartColleaguesOpen && 'rotate-90')} aria-hidden='true' />
                </button>
              )}
              {colleagueUsers.length > 0 && <Card id='pwa-colleagues-today' className={cn('pwa-review-colleagues space-y-2.5 p-4', !prestartColleaguesOpen && 'pwa-prestart-team-collapsed')}>
                <div className='flex items-center gap-2'>
                  <span className='employee-material-heading-icon employee-material-accent-icon employee-material-neutral-icon' aria-hidden='true'>
                    <ColleaguesGlyph />
                  </span>
                  <h2 className='text-base font-extrabold text-slate-950'>Коллеги сегодня</h2>
                </div>
                {workingColleagues.length > 0 && <ColleagueGroup title='Сейчас работают' people={workingColleagues} tone='green' displayName={(person) => personDisplayName(person.name)} detail={colleagueDetail} />}
                {completedColleagues.length > 0 && <ColleagueGroup title='Завершили день' people={completedColleagues} tone='slate' displayName={(person) => personDisplayName(person.name)} detail={colleagueDetail} />}
                {scheduledColleagues.length > 0 && <ColleagueGroup title={needsWorkdayEndReminder(user) ? 'Ещё не начали день' : 'Ещё не начали смену'} people={scheduledColleagues} tone='amber' displayName={(person) => personDisplayName(person.name)} detail={colleagueDetail} />}
                {vacationColleagues.length > 0 && <ColleagueGroup title='В отпуске' people={vacationColleagues} tone='slate' displayName={(person) => personDisplayName(person.name)} detail={(person) => {
                  const vacation = departmentVacationForDate(today, person.id);
                  return vacation ? `До ${formatDateLabel(vacation.dateTo)}` : null;
                }} />}
                {offColleagues.length > 0 && <ColleagueGroup title='Сегодня выходной' people={offColleagues} tone='slate' displayName={(person) => personDisplayName(person.name)} />}
                {missingColleagues.length > 0 && <ColleagueGroup title='График не заполнен' people={missingColleagues} tone='amber' displayName={(person) => personDisplayName(person.name)} />}
              </Card>}
            </div>
          )}

          {activeTab === 'schedule' && (
            <div className={cn('pwa-schedule-view space-y-3', bulkScheduleMode && 'schedule-plan-editor')}>
              {!bulkScheduleMode && <Card className='employee-material-schedule-switch-card p-1.5'>
                <div className='employee-material-segment grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1'>
                  {[
                    { id: 'list' as const, label: 'Ближайшие дни' },
                    { id: 'month' as const, label: 'Весь месяц' },
                  ].map((mode) => (
                    <button
                      key={mode.id}
                      type='button'
                      disabled={bulkScheduleMode}
                      aria-pressed={scheduleMode === mode.id}
                      onClick={() => {
                        setScheduleMode(mode.id);
                        if (mode.id === 'month') {
                          setCalendarMonth(monthKeyFromDate(today));
                          setSelectedScheduleDate(today);
                        }
                      }}
                      className={cn(
                        'employee-material-segment-option h-10 rounded-xl text-sm font-extrabold transition disabled:cursor-not-allowed disabled:opacity-70',
                        scheduleMode === mode.id ? 'is-active' : 'text-slate-500',
                      )}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </Card>}


              {scheduleMode === 'list' && (
                <div className='grid gap-2.5'>
                  {!bulkScheduleMode && scheduleMonthLoaded && calendarDays.some(cell => cell.inMonth && canEditOwnScheduleDate(cell.date) && !ownVacationForDate(cell.date)) && (
                    <button type='button' className='schedule-plan-entry' onClick={startBulkSchedule}>
                      <Pencil className='h-4 w-4' aria-hidden='true' />
                      <span>{incompleteScheduleDates.length ? 'Заполнить график' : 'Изменить график'}</span>
                    </button>
                  )}
                  {previewDates.map((date) => (
                    <ScheduleDayCard key={date} date={date} compact listView />
                  ))}
                </div>
              )}

              {scheduleMode === 'month' && (
                <>
                  <Card className='employee-material-calendar-card space-y-2 p-2.5' data-editing={bulkScheduleMode || undefined}>
                  {!bulkScheduleMode && <div className='flex items-center justify-between gap-2'>
                    <button
                      type='button'
                      className='employee-material-calendar-nav flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-800 hover:bg-slate-200'
                      disabled={bulkScheduleMode}
                      onClick={() => {
                        const next = addMonths(calendarMonth, -1);
                        setCalendarMonth(next);
                        setSelectedScheduleDate(`${next}-01`);
                      }}
                      aria-label='Предыдущий месяц'
                    >
                      <ChevronLeft className='h-5 w-5' />
                    </button>
                    <div className='min-w-0 text-center'>
                      <p className='pwa-calendar-month-title truncate text-base font-extrabold text-slate-950'>{monthTitle(calendarMonth)}</p>
                      {calendarMonth !== monthKeyFromDate(today) ? (
                        <button
                          type='button'
                          className='mt-0.5 text-[11px] font-extrabold leading-none text-green-700'
                          disabled={bulkScheduleMode}
                          onClick={() => {
                            setCalendarMonth(monthKeyFromDate(today));
                            setSelectedScheduleDate(today);
                          }}
                        >
                          К текущему месяцу
                        </button>
                      ) : scheduleMonthLoading ? <p className='mt-0.5 text-[11px] text-slate-500'>Обновляем…</p> : null}
                    </div>
                    <button
                      type='button'
                      className='employee-material-calendar-nav flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-800 hover:bg-slate-200'
                      disabled={bulkScheduleMode}
                      onClick={() => {
                        const next = addMonths(calendarMonth, 1);
                        setCalendarMonth(next);
                        setSelectedScheduleDate(`${next}-01`);
                      }}
                      aria-label='Следующий месяц'
                    >
                      <ChevronRight className='h-5 w-5' />
                    </button>
                  </div>}

                  {!bulkScheduleMode && scheduleMonthLoaded && calendarDays.some(cell => cell.inMonth && canEditOwnScheduleDate(cell.date) && !ownVacationForDate(cell.date)) && (
                    <button type='button' className='schedule-plan-entry' onClick={startBulkSchedule}>
                      <Pencil className='h-4 w-4' aria-hidden='true' />
                      <span>{incompleteScheduleDates.length ? 'Заполнить график' : 'Изменить график'}</span>
                    </button>
                  )}

                  {bulkScheduleMode && (
                    <div className='schedule-plan-heading'>
                      <h2>Изменить график</h2>
                      <button type='button' className='schedule-plan-close' aria-label='Выйти из редактирования графика' disabled={isSaving} onClick={() => bulkSelectionChanged ? setBulkScheduleExitConfirmOpen(true) : cancelBulkSchedule()}>
                        <X className='h-5 w-5' aria-hidden='true' />
                      </button>
                      <p aria-live='polite'>{bulkScheduleTool === 'working' ? 'Отметьте рабочие дни.' : 'Отметьте выходные.'}</p>
                      <div className='schedule-plan-tools' role='group' aria-label='Какие дни отметить'>
                        {([['working', 'Работаю'], ['off', 'Выходной']] as const).map(([status, label]) => (
                          <button key={status} type='button' aria-pressed={bulkScheduleTool === status} data-status={status} disabled={isSaving} onClick={() => setBulkScheduleTool(status)}>
                            <span aria-hidden='true' />{label}
                          </button>
                        ))}
                      </div>
                      <p className='schedule-plan-month'>{monthTitle(calendarMonth)}</p>
                    </div>
                  )}

                  <div className='pwa-calendar-weekdays grid grid-cols-7 gap-1 text-center text-xs font-extrabold text-slate-500'>
                    {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((day) => (
                      <span key={day}>{day}</span>
                    ))}
                  </div>

                  <div className='pwa-calendar-grid grid grid-cols-7 gap-1'>
                    {calendarDays.map((cell) => {
                      const ownEntry = ownScheduleByDate.get(cell.date);
                      const displayStatus = bulkScheduleMode
                        ? ownVacationForDate(cell.date) ? 'vacation' : ownEntry?.status
                        : ownCalendarStatus(cell.date, ownEntry?.status);
                      const ownVacation = displayStatus === 'vacation';
                      const workingInitials = getWorkingInitials(cell.date);
                      const vacationInitials = getVacationInitials(cell.date);
                      const selected = selectedScheduleDate === cell.date;
                      const isToday = cell.date === today;
                      const isPast = cell.date < today;
                      const isOutsideMonth = !cell.inMonth;
                      const isLockedMissing = !displayStatus && isPast && !canEditDianaPastSchedule(user, cell.date, today);
                      const bulkEligible = bulkScheduleMode && bulkEditableDates.includes(cell.date);
                      const bulkStatus = bulkEligible ? bulkScheduleDraft[cell.date] ?? bulkOriginalStatuses[cell.date] : null;
                      const bulkChanged = bulkEligible && Object.prototype.hasOwnProperty.call(bulkScheduleDraft, cell.date);
                      const bulkWorking = bulkEligible && bulkStatus === 'working';
                      const statusClass =
                        !scheduleMonthLoaded
                          ? 'bg-slate-50 text-slate-400 ring-slate-100'
                          : isOutsideMonth
                            ? 'bg-transparent text-slate-400 ring-transparent'
                          : bulkWorking
                            ? 'bg-[#9ed3ae] text-[#123d21] ring-green-300'
                          : bulkEligible && bulkStatus === 'off'
                            ? 'bg-[#e7ebe9] text-slate-800 ring-[#c7cfcb]'
                          : bulkEligible
                            ? 'employee-material-calendar-missing bg-[#fbfcfe] text-slate-600 ring-[#dfe4ea]'
                          : ownVacation
                            ? 'bg-[#e8f1fb] text-[#24476b] ring-[#b8cee5]'
                          : displayStatus === 'working'
                          ? 'bg-[#9ed3ae] text-[#123d21] ring-[#9ed1a7]'
                          : displayStatus === 'off'
                            ? 'bg-[#dce2df] text-[#26332d] ring-[#aebbb5]'
                            : isLockedMissing
                              ? 'bg-[#eef0ed] text-slate-500 ring-[#d9ddda]'
                            : 'employee-material-calendar-missing bg-[#fbfcfe] text-slate-600 ring-[#dfe4ea]';

                      return (
                        <button
                          key={cell.date}
                          type='button'
                          onClick={() => {
                            if (bulkScheduleMode) toggleBulkScheduleDate(cell.date);
                            else if (cell.inMonth) {
                              setSelectedScheduleDate(cell.date);
                              // Approved 2026-11-08: a tap on an editable day opens «Изменить мой день» at once.
                              if (canEditOwnScheduleDate(cell.date) && !ownVacation) setEditingScheduleDate(cell.date);
                            }
                          }}
                          aria-label={`${formatDateLabel(cell.date)}${isToday ? ', сегодня' : ''}, ${!scheduleMonthLoaded ? 'загрузка графика' : bulkScheduleMode && !bulkEligible ? 'недоступно для изменения' : bulkEligible ? bulkStatus === 'working' ? 'рабочий день' : bulkStatus === 'off' ? 'выходной' : 'график не отмечен' : ownVacation ? 'отпуск' : displayStatus === 'working' ? 'рабочий день' : displayStatus === 'off' ? 'выходной' : 'график не отмечен'}${bulkChanged ? ', изменено' : ''}`}
                          aria-pressed={bulkScheduleMode ? bulkEligible ? bulkChanged : undefined : selected}
                          aria-current={isToday ? 'date' : undefined}
                          data-schedule-status={bulkEligible ? bulkStatus ?? 'missing' : ownVacation ? 'vacation' : displayStatus ?? (isLockedMissing ? 'past-missing' : 'missing')}
                          data-schedule-changed={bulkChanged || undefined}
                          disabled={isOutsideMonth || (bulkScheduleMode && (!bulkEligible || isSaving))}
                          className={cn(
                            'employee-material-calendar-day flex aspect-square min-w-0 flex-col overflow-hidden rounded-lg p-1 text-left ring-1 transition hover:scale-[1.01] disabled:hover:scale-100',
                            statusClass,
                            isOutsideMonth && 'opacity-30',
                            bulkScheduleMode && !bulkEligible && 'opacity-55',
                            bulkEligible && 'schedule-plan-cell',
                            bulkChanged && 'schedule-plan-changed',
                            !bulkScheduleMode && selected && 'is-selected',
                            isToday && 'is-today',
                          )}
                        >
                          <span className='flex w-full min-w-0 items-start justify-between gap-0.5'>
                            <span className='text-[13px] font-extrabold leading-none'>{cell.day}</span>{bulkChanged && <Check className='schedule-plan-check' aria-hidden='true' />}
                            <span className='text-[9px] font-extrabold leading-none'>
                              {scheduleMonthLoaded
                                ? isOutsideMonth
                                  ? ''
                                  : bulkEligible
                                    ? (bulkStatus === 'working' ? 'Раб.' : bulkStatus === 'off' ? 'Вых.' : '—')
                                    : ownVacation
                                      ? 'Отп.'
                                    : isLockedMissing
                                      ? '—'
                                      : scheduleCellLabel(displayStatus)
                                : '…'}
                            </span>
                          </span>
                          <span className={cn(
                            'mt-auto flex max-w-full flex-wrap items-end gap-x-1 gap-y-0 text-[9px] font-extrabold leading-[10px]',
                            scheduleMonthLoaded && workingInitials.count === 0 && workingInitials.complete ? 'text-amber-700' : 'text-green-800',
                          )}>
                            {!bulkScheduleMode && scheduleMonthLoaded && !isOutsideMonth && workingInitials.count === 0 && workingInitials.complete && <span>Никого</span>}
                            {!bulkScheduleMode && scheduleMonthLoaded && !isOutsideMonth && workingInitials.initials.map((value, index) => <span key={`${cell.date}-working-${index}`}>{value}</span>)}
                            {!bulkScheduleMode && scheduleMonthLoaded && !isOutsideMonth && workingInitials.extraCount > 0 && <span>+{workingInitials.extraCount}</span>}
                          </span>
                          {!bulkScheduleMode && scheduleMonthLoaded && !isOutsideMonth && vacationInitials.count > 0 && (
                            <span className='mt-0.5 flex max-w-full flex-wrap gap-x-1 gap-y-0 text-[8px] font-extrabold leading-[9px] text-[#365b7d]'>
                              {vacationInitials.initials.map((value, index) => <span key={`${cell.date}-vacation-${index}`}>{value}</span>)}
                              {vacationInitials.extraCount > 0 && <span>+{vacationInitials.extraCount}</span>}
                              <span>отп.</span>
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className='pwa-calendar-legend flex flex-nowrap items-center justify-center gap-3 px-0.5 text-[10px] font-extrabold text-slate-600'>
                    <span className='inline-flex min-w-0 items-center gap-1 whitespace-nowrap'><span className='h-2.5 w-2.5 shrink-0 rounded bg-[#9ed3ae] ring-1 ring-[#9ed1a7]' />Работа</span>
                    <span className='inline-flex min-w-0 items-center gap-1 whitespace-nowrap'><span className='h-2.5 w-2.5 shrink-0 rounded bg-[#dce2df] ring-1 ring-[#aebbb5]' />Выходной</span>
                    {calendarDays.some((cell) => cell.inMonth && ownVacationForDate(cell.date)) && <span className='inline-flex min-w-0 items-center gap-1 whitespace-nowrap'><span className='h-2.5 w-2.5 shrink-0 rounded bg-[#e8f1fb] ring-1 ring-[#b8cee5]' />Отпуск</span>}
                    {incompleteScheduleDates.length > 0 && <span className='inline-flex min-w-0 items-center gap-1 whitespace-nowrap'><span className='h-2.5 w-2.5 shrink-0 rounded bg-[#fbfcfe] ring-1 ring-[#dfe4ea]' />Не выбрано</span>}
                  </div>

                  {scheduleMonthLoaded && !bulkScheduleMode && (
                    upcomingOwnVacation ? (
                      <button
                        type='button'
                        className='flex w-full items-center justify-between gap-3 rounded-xl bg-[#eef5fc] px-3 py-2.5 text-left text-[#365b7d] ring-1 ring-[#bfd2e6]'
                        onClick={() => openVacationEditor(upcomingOwnVacation)}
                      >
                        <span className='flex min-w-0 items-center gap-2'>
                          <CalendarDays className='h-4 w-4 shrink-0' aria-hidden='true' />
                          <span className='text-xs font-semibold leading-snug'>Отпуск · {formatSchedulePeriod(upcomingOwnVacation.dateFrom, upcomingOwnVacation.dateTo)}</span>
                        </span>
                        <span className='shrink-0 text-xs font-extrabold'>Изменить</span>
                      </button>
                    ) : <button type='button' className='pwa-schedule-vacation w-full justify-center py-2' onClick={() => openVacationEditor(null)}><CalendarDays className='h-4 w-4' />Отметить отпуск</button>
                  )}

                  {scheduleMonthLoaded && !bulkScheduleMode && selectedScheduleDate.startsWith(`${calendarMonth}-`) && (
                    <ScheduleDayCard date={selectedScheduleDate} selected compact />
                  )}

                  {!scheduleMonthLoaded ? (
                    <div className='rounded-lg bg-slate-50 px-3 py-4 text-center text-sm font-bold text-slate-500'>
                      Загружаем выбранный месяц…
                    </div>
                  ) : null}
                  </Card>
                </>
              )}
              {bulkScheduleMode && !bulkScheduleConfirmOpen && !bulkScheduleExitConfirmOpen && (
                <div className='pwa-schedule-savebar schedule-plan-savebar sticky z-50 w-full'>
                  <div>
                    <p aria-live='polite'>
                      К сохранению: <strong>{bulkCounts.workingDays}</strong> раб. · <strong>{bulkCounts.offDays}</strong> вых.
                    </p>
                    <p className='schedule-plan-unchanged'>Остальные дни не изменятся.</p>
                    <Button
                      type='button'
                      className='employee-material-green-action h-11 w-full rounded-xl text-sm font-black'
                      disabled={isSaving || bulkCounts.totalDays === 0}
                      onClick={() => {
                        if (bulkReducedCount > 0 || bulkEmptyCount > 0) setBulkScheduleConfirmOpen(true);
                        else void saveBulkSchedule();
                      }}
                    >
                      {isSaving ? 'Сохраняем…' : 'Сохранить график'}
                    </Button>
                    <Button
                      type='button'
                      className='employee-material-secondary-action schedule-plan-exit mt-2 h-11 w-full rounded-xl text-sm font-bold'
                      disabled={isSaving}
                      onClick={() => bulkSelectionChanged ? setBulkScheduleExitConfirmOpen(true) : cancelBulkSchedule()}
                    >
                      Выйти без сохранения
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

        </div>
      </div>

        {!mobileNavigation && !bulkScheduleMode && !bulkScheduleConfirmOpen && !bulkScheduleExitConfirmOpen && !editingScheduleDate && !pendingScheduleChange && !vacationEditorOpen && <EmployeeNavigation procurementEnabled={user.portalArea === 'PROCUREMENT'} active={activeTab === 'attention' ? 'day' : activeTab} payrollEnabled={payrollEnabled} onSelect={section => {
          if (section === 'schedule' && activeTab !== 'schedule') {
            setCalendarMonth(monthKeyFromDate(today));
            setSelectedScheduleDate(today);
          }
          setActiveTab(section);
          return true;
        }} />}
    </WorkdayRoot>
    </EmployeeRetailPromoProvider>
  );
}
