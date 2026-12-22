import { NEPAL_TZ } from '../../utils/nepalTime';
import HeaderSlot from '../../components/ui/HeaderSlot';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { useDirtyGuard, useGuardedNavigate } from '../../contexts/DirtyGuardContext';
import Icon from '../../components/AppIcon';
import Button from '../../components/ui/Button';
import AppShell from '../../components/ui/AppShell';
import { StaffSide, StaffOverview } from './components/ProfileDashboard';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import { useAuth } from '../../contexts/AuthContext';
import { useBranch } from '../../contexts/BranchContext';
import TransferFromCalendarModal from '../branch-manager-dashboard/components/calendar/TransferFromCalendarModal';
import { useOrg } from '../../contexts/OrgContext';
import { useIndustry } from '../../hooks/useIndustry';
import {
  fetchTherapistsForManagement,
  getStaffProfileTabRaw,
  upsertTherapistWorkingHours,
  createTherapist,
  updateTherapist,
  uploadStaffPhoto,
  setStaffCompensation,
} from '../../services/api';
import * as profileApi from '../../services/therapistProfileApi';
import { parsePhone } from '../../components/ui/CountryCodeSelect';
import { phoneFieldProblem, phoneFieldValue } from '../../components/ui/PhoneField';
import { nepalNow } from '../../utils/customerDirectory';
import { hoursFromShiftRow, timeToMinutes, DB_DOW_LABELS } from '../../utils/staffDay';
import { todayStatusLine, STATUS_DOT_COLOR } from '../../utils/todayStatusLine';
import { useAvailabilityConflictGuard } from '../../hooks/useAvailabilityConflictGuard';
import { hoursChange } from '../../services/availabilityConflicts';
import { nepalClock } from '../../services/therapistsOverview';
import {
  changedKeys, hoursChanged, changedHourDays, payChanged, diffServiceIds, monthOf, attendanceSummary,
} from './profileModel';
import OverviewSection from './sections/OverviewSection';
import ProfileSection from './sections/ProfileSection';
import ServicesSection from './sections/ServicesSection';
import HoursSection from './sections/HoursSection';
import PaySection from './sections/PaySection';
import HistorySection from './sections/HistorySection';
import TodayBookingPanel from './sections/TodayBookingPanel';
import TransferManagementModal from '../../components/ui/TransferManagementModal';
import TransferPill from '../../components/ui/TransferPill';
import { describeTransfer, transferState } from '../../utils/transferText';
import { toKathmanduParts } from '../branch-manager-dashboard/components/calendar/calendarDates';
import { formatClockTime } from '../../utils/clockTime';
import { useUse24h } from '../../hooks/useUse24h';
import { Problem, Loading, Section, EditBar, npr } from './sections/ui';
import { friendlyError } from '../../utils/friendlyError';
import Tooltip from 'components/ui/Tooltip';
import useScreenReady from 'hooks/useScreenReady';
import { LinkButton } from 'components/base/buttons/link-button';
import PageCrumbs from 'components/ui/PageCrumbs';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from 'components/base/drawer/drawer';

// Every error on this page reaches the screen through shown(): friendly words in the UI, the raw error kept in the console.
const shown = (err, fallback) => { console.error('[staff-detail]', err?.message || err); return friendlyError(err, fallback); };
const LOAD_ERROR_COPY = "Couldn't load this team member. Please try again.";
const SECTION_ERROR_COPY = "Couldn't load this section. Please try again.";

const EMPTY_FORM = { name: '', gender: 'Male', positions: [], specialties: '', isServiceStaff: true, showOnline: true, photoUrl: '', bio: '', experienceYears: '', rating: '', phone: '', countryCode: '+977', address: '', city: '', email: '', pronouns: '' };
const FORM_KEYS = Object.keys(EMPTY_FORM);
const EMPTY_PAY = { monthlySalary: '', commissionRate: '', productCommissionRate: '' };

const DEFAULT_WORKING_HOURS = Array.from({ length: 7 }, (_, dayOfWeek) => ({
  dayOfWeek, dayLabel: DB_DOW_LABELS[dayOfWeek], startTime: null, endTime: null, isDayOff: true, breaks: [],
}));

const SECTIONS = [
  { id: 'overview', label: 'Overview', slug: 'overview' },
  { id: 'today', label: 'Today', slug: 'today' },
  { id: 'profile', label: 'Profile', slug: 'profile' },
  { id: 'services', label: 'Services', slug: 'services' },
  { id: 'hours', label: 'Working hours', slug: 'working-hours' },
  { id: 'pay', label: 'Pay', slug: 'pay' },
  { id: 'history', label: 'History', slug: 'history' },
];
const idOfSlug = (slug) => SECTIONS.find((s) => s.slug === slug || s.id === slug)?.id;
const TITLES = { profile: 'Profile', services: 'Services', hours: 'Working hours', pay: 'Pay' };

const initialsOf = (name) => (name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?';
const sinceText = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: NEPAL_TZ }) : null);

const StaffDetailPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { orgSlug, staffId } = useParams();
  const { profile } = useAuth();
  const { branchId, branches, isOverall } = useBranch();
  const { enableStaffRatings } = useOrg();
  const { staffLabel, staffLabelPlural, locationLabel } = useIndustry();
  const { confirmConflicts, conflictModal } = useAvailabilityConflictGuard();
  const role = profile?.role || 'staff';
  const isEdit = !!staffId;
  const isAdmin = role === 'admin';
  const isViewer = role === 'admin_viewer';

  const { today, hm: nowTime } = nepalNow();
  const periodMonth = monthOf(today);

  // ── core record ───────────────────────────────────────────────────────────
  const [pageLoading, setPageLoading] = useState(isEdit);
  const [loadError, setLoadError] = useState(null);
  const [therapist, setTherapist] = useState(null);
  useScreenReady('staff_profile', { loading: pageLoading, record: therapist, error: loadError }); // ZNLY-515: the profile head is drawn (or the error)
  // ZNLY-113: a manager of ANOTHER branch opening a visitor's profile reads it: the home branch owns the profile, hours and pay.
  // `visitor` (set once the person has loaded, below) is the viewer-is-not-home case; admins are never read-only because of it.
  const [visitorHome, setVisitorHome] = useState(false);
  const isVisitor = (visitorHome || !!therapist?.visitingHere) && !isAdmin;
  const canEdit = !isViewer && !isVisitor;                          // manager + admin
  const canSeePay = !isVisitor && (role === 'admin' || role === 'admin_viewer'); // same rule as Payroll: admins edit, view-only admins read; managers and staff never see pay
  const canEditPay = isAdmin;
  const [allPositionNames, setAllPositionNames] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saved, setSaved] = useState({ form: EMPTY_FORM, hours: DEFAULT_WORKING_HOURS, pay: EMPTY_PAY, serviceIds: [] });
  const [workingHours, setWorkingHours] = useState(DEFAULT_WORKING_HOURS);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(null);       // one section open at a time: profile | services | hours | pay
  const [ask, setAsk] = useState(null);               // { next, field } while the switch dialog is up
  const [current, setCurrent] = useState(isEdit ? 'overview' : 'profile'); // the open tab (the new-staff form starts on Profile)
  const [compact, setCompact] = useState(false);
  const [openBooking, setOpenBooking] = useState(null);
  const rootRef = useRef(null); // the shell's inner `.content-scroll` is found from here (AppShell's context is below this component)
  const headerRef = useRef(null);
  const therapistRef = useRef(null);

  // ── per-section data ──────────────────────────────────────────────────────
  const [pay, setPay] = useState(EMPTY_PAY);
  const [payLoading, setPayLoading] = useState(false);
  const [payError, setPayError] = useState(null);
  const [matrix, setMatrix] = useState(null);
  const [matrixLoading, setMatrixLoading] = useState(false);
  const [matrixError, setMatrixError] = useState(null);
  const [ticked, setTicked] = useState(new Set());
  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState(null);
  const [overrides, setOverrides] = useState([]);
  const [overridesLoading, setOverridesLoading] = useState(false);
  const [overridesError, setOverridesError] = useState(null);
  const loadEarningsRef = useRef(() => {});
  const [earnings, setEarnings] = useState(null);
  const [earningsLoading, setEarningsLoading] = useState(false);
  const [earningsError, setEarningsError] = useState(null);
  const [attendance, setAttendance] = useState(null);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [attendanceError, setAttendanceError] = useState(null);
  const [activity, setActivity] = useState(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState(null);
  const [activityFilter, setActivityFilter] = useState('all');

  // Create: admin picks the branch (pre-filled from the switcher, empty on Overall); a manager or a one-branch tenant has no choice.
  const [pickedBranch, setPickedBranch] = useState(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const singleBranch = (branches || []).length <= 1;
  const createBranchId = role === 'manager' ? profile?.branch_id
    : singleBranch && branches?.[0] ? branches[0].id
      : (pickedBranch ?? (isOverall ? '' : branchId));
  const effectiveBranchId = isEdit ? (therapist?.branch_id || null) : (createBranchId || null);
  const branchName = (branches || []).find((b) => b.id === effectiveBranchId)?.name || profile?.branches?.name || '';
  const firstName = (form.name || '').trim().split(/\s+/)[0] || '';

  const visibleSections = useMemo(() => SECTIONS.filter((s) => {
    if (!isEdit) return ['profile', 'services', 'hours'].includes(s.id);
    if (s.id === 'profile') return false; // a saved person edits the profile in a drawer from the profile card, not in a tab
    if (s.id === 'pay') return canSeePay;
    if (s.id === 'services' || s.id === 'today') return form.isServiceStaff;
    return true;
  }), [isEdit, canSeePay, form.isServiceStaff]);
  useEffect(() => { setVisitorHome(!!(isEdit && therapist?.branch_id && branchId && !isOverall && therapist.branch_id !== branchId)); }, [isEdit, therapist?.branch_id, branchId, isOverall]);

  // ── loading ───────────────────────────────────────────────────────────────
  // ZNLY-495: everything the page draws on first paint comes from ONE request (get_staff_profile); each loader below picks its piece out of it (one shared read per person + day).
  const profileRaw = useCallback(() => profileApi.loadStaffProfile({ therapistId: staffId, today, month: periodMonth, role }), [staffId, today, periodMonth, role]);
  useEffect(() => {
    if (!effectiveBranchId) { setAllPositionNames([]); return; }
    (async () => {
      if (isEdit) { const pr = await profileRaw(); if (!pr.error) setAllPositionNames(profileApi.positionNamesFromRaw(pr.data)); return; }   // ZNLY-495: one request for the whole page
      const { data } = await fetchTherapistsForManagement(effectiveBranchId);
      const names = new Set();
      (data || []).forEach((t) => { if (t.position) t.position.split('/').forEach((p) => names.add(p.trim())); });
      setAllPositionNames(Array.from(names).sort());
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveBranchId, isEdit, profileRaw]);

  const formFromRecord = (t) => {
    const { dial, national } = parsePhone(t.phone);
    return {
      name: t.name,
      gender: t.gender || 'Male',
      // Position is single-select: a legacy '/'-joined value collapses to its first token and is written back clean on save.
      positions: t.position ? [t.position.split('/')[0].trim()] : [],
      specialties: (t.specialties || []).join(', '),
      isServiceStaff: t.is_service_staff !== false,
      showOnline: t.show_online !== false,
      photoUrl: t.photo_url || '',
      bio: t.bio || '',
      experienceYears: t.experience_years != null ? String(t.experience_years) : '',
      rating: t.rating != null ? String(t.rating) : '',
      phone: national,
      countryCode: dial,
      originalPhone: t.phone || '',
      address: t.address || '',
      city: t.city || '',
      email: t.email || '',
      pronouns: t.pronouns || '',
    };
  };

  const loadTherapist = useCallback(async () => {
    if (!isEdit) return;
    if (therapistRef.current?.id !== staffId) setPageLoading(true);
    setLoadError(null);
    const pr = await profileRaw();
    if (pr.error) {
      setLoadError(shown(pr.error, LOAD_ERROR_COPY));
      setPageLoading(false);
      return;
    }
    const head = profileApi.profileHeadFromRaw(pr.data);
    const t = head.therapist;
    const f = formFromRecord(t);
    const hours = head.hours || DEFAULT_WORKING_HOURS;
    therapistRef.current = t;
    setTherapist(t);
    setForm(f);
    setWorkingHours(hours);
    setPhotoFile(null);
    setPhotoPreview(t.photo_url || null);
    setSaved((s) => ({ ...s, form: f, hours }));
    setPageLoading(false);
  }, [isEdit, staffId, profileRaw]);

  useEffect(() => { loadTherapist(); }, [loadTherapist]);

  const loadOverview = useCallback(async () => {
    if (!isEdit || !effectiveBranchId) return;
    setOverviewLoading(true); setOverviewError(null);
    if (canSeePay) setEarningsLoading(true);
    // A visitor's home rows are not readable from here: ask the branch they are visiting (its shift call returns them too).
    const visiting = therapist?.visitingHere?.branchId;
    const pr = await profileRaw();
    const r = pr.error ? { data: null, error: pr.error } : await profileApi.fetchTherapistOverview({ therapistId: staffId, branchId: visiting || effectiveBranchId, today, role, raw: pr.data });
    if (r.error) setOverviewError(shown(r.error, SECTION_ERROR_COPY)); else setOverview(r.data);
    setOverviewLoading(false);
    // ZNLY-495: the overview already ran this month's earnings chain for the same branch: reuse it (a visitor's, or a failed overview, reads on its own).
    const er = r.data?.earningsResult;
    if (canSeePay && !visiting && er) { if (er.error) setEarningsError(shown(er.error, SECTION_ERROR_COPY)); else { setEarnings(er.data); setEarningsError(null); } setEarningsLoading(false); }
    else if (canSeePay) loadEarningsRef.current();
  }, [isEdit, staffId, effectiveBranchId, today, role, canSeePay, therapist?.visitingHere?.branchId, profileRaw]);

  const loadMatrix = useCallback(async () => {
    if (!isEdit || !effectiveBranchId) return;
    setMatrixLoading(true); setMatrixError(null);
    const tab = await getStaffProfileTabRaw({ therapistId: staffId, tab: 'services' });
    const r = tab.error ? { data: null, error: tab.error } : await profileApi.fetchTherapistServiceMatrix({ therapistId: staffId, branchId: effectiveBranchId, raw: tab.data });
    if (r.error) setMatrixError(shown(r.error, SECTION_ERROR_COPY));
    else {
      setMatrix(r.data);
      const ids = r.data.categories.flatMap((c) => c.services.filter((s) => s.ticked && !s.openToAll).map((s) => s.id));
      setTicked(new Set(ids));
      setSaved((s) => ({ ...s, serviceIds: ids }));
    }
    setMatrixLoading(false);
  }, [isEdit, staffId, effectiveBranchId]);

  const loadPay = useCallback(async () => {
    if (!isEdit || !canSeePay || !effectiveBranchId) return;
    setPayLoading(true); setPayError(null);
    const r = await profileRaw();
    if (r.error) setPayError(shown(r.error, SECTION_ERROR_COPY));
    else {
      const p = profileApi.payRatesFromRaw(r.data) || EMPTY_PAY;
      setPay(p);
      setSaved((s) => ({ ...s, pay: p }));
    }
    setPayLoading(false);
  }, [isEdit, canSeePay, effectiveBranchId, profileRaw]);

  const loadOverrides = useCallback(async () => {
    if (!isEdit || !effectiveBranchId) return;
    setOverridesLoading(true); setOverridesError(null);
    const r = await profileRaw();
    if (r.error) setOverridesError(shown(r.error, SECTION_ERROR_COPY));
    else setOverrides(profileApi.overridesFromRaw(r.data, today));
    setOverridesLoading(false);
  }, [isEdit, effectiveBranchId, today, profileRaw]);

  const loadEarnings = useCallback(async () => {
    if (!isEdit || !canSeePay || !effectiveBranchId) return;
    setEarningsLoading(true); setEarningsError(null);
    const pr = await profileRaw();
    const r = pr.error ? pr : await profileApi.fetchTherapistEarnings({ therapistId: staffId, branchId: effectiveBranchId, periodMonth, role, raw: pr.data });
    if (r.error) setEarningsError(shown(r.error, SECTION_ERROR_COPY)); else setEarnings(r.data);
    setEarningsLoading(false);
  }, [isEdit, canSeePay, effectiveBranchId, staffId, periodMonth, role, profileRaw]);

  const loadAttendance = useCallback(async () => {
    if (!isEdit) return;
    setAttendanceLoading(true); setAttendanceError(null);
    const pr = await profileRaw();
    const r = pr.error ? pr : await profileApi.fetchTherapistAttendanceMonth({ therapistId: staffId, month: periodMonth, raw: pr.data });
    if (r.error) setAttendanceError(shown(r.error, SECTION_ERROR_COPY)); else setAttendance(r.data);
    setAttendanceLoading(false);
  }, [isEdit, staffId, periodMonth, profileRaw]);

  // Transfers: the open one drives the banner and Today's slot; the panel is the same docked panel as the calendar's.
  const [transfers, setTransfers] = useState([]);
  const [transferPanel, setTransferPanel] = useState(false);
  const [use24h] = useUse24h();
  const loadTransfers = useCallback(async () => {
    if (!isEdit) return;
    const pr = await profileRaw();
    const r = pr.error ? pr : await profileApi.fetchTherapistTransfers({ therapistId: staffId, raw: pr.data });
    if (!r.error) setTransfers(r.data || []);
  }, [isEdit, staffId, profileRaw]);

  const loadActivity = useCallback(async () => {
    if (!isEdit || therapistRef.current?.visitingHere) return;   // a visitor's change log is the home branch's business (the RPC refuses it)
    setActivityLoading(true); setActivityError(null);
    const f = activityFilter === 'pay' && !canSeePay ? 'none' : activityFilter;
    const [pr, tab] = await Promise.all([profileRaw(), getStaffProfileTabRaw({ therapistId: staffId, tab: 'activity', args: { filter: f === 'none' ? 'all' : f, limit: 50 } })]);   // 'none' (Pay filter, no pay role) keeps today's empty feed: the helper drops it
    const r = pr.error || tab.error ? { data: null, error: pr.error || tab.error }
      : await profileApi.fetchTherapistActivity({ therapistId: staffId, filter: activityFilter, limit: 50, role, labels: { branch: (locationLabel || 'branch').toLowerCase() }, use24h, raw: tab.data, profileRaw: pr.data });
    if (r.error) setActivityError(shown(r.error, SECTION_ERROR_COPY)); else setActivity(r.data);
    setActivityLoading(false);
  }, [isEdit, staffId, activityFilter, role, locationLabel, use24h, profileRaw, canSeePay]);

  // Everything the header / menu needs loads once the record is here; heavier sections load when opened.
  useEffect(() => {
    if (!therapist) return;
    loadOverview(); loadMatrix(); loadPay(); loadOverrides();
  }, [therapist, loadOverview, loadMatrix, loadPay, loadOverrides]);
  loadEarningsRef.current = loadEarnings;
  useEffect(() => { if (therapist) loadAttendance(); }, [therapist, loadAttendance]);
  useEffect(() => { if (therapist) loadActivity(); }, [therapist, loadActivity]);
  useEffect(() => { if (therapist) loadTransfers(); }, [therapist, loadTransfers]);

  // A saved filter chip that the role may not see (Pay) falls back to All.
  useEffect(() => { if (!canSeePay && activityFilter === 'pay') setActivityFilter('all'); }, [canSeePay, activityFilter]);

  // ── dirty tracking ────────────────────────────────────────────────────────
  const changedFormKeys = useMemo(() => {
    const keys = changedKeys(saved.form, form, FORM_KEYS);
    return photoFile ? [...keys, 'photo'] : keys;
  }, [saved.form, form, photoFile]);
  const serviceDiff = useMemo(() => diffServiceIds(saved.serviceIds, [...ticked]), [saved.serviceIds, ticked]);
  const servicesDirty = isEdit && (serviceDiff.added.length + serviceDiff.removed.length) > 0;
  const hoursDirty = isEdit ? hoursChanged(saved.hours, workingHours) : hoursChanged(DEFAULT_WORKING_HOURS, workingHours);
  const payDirty = isEdit && canEditPay && payChanged(saved.pay, pay);

  // ── per-section dirty counts ──────────────────────────────────────────────
  const payCount = payDirty ? ['monthlySalary', 'commissionRate', 'productCommissionRate'].filter((k) => Number(pay[k] || 0) !== Number(saved.pay[k] || 0)).length : 0;
  const hoursCount = hoursDirty ? Math.max(1, changedHourDays(isEdit ? saved.hours : DEFAULT_WORKING_HOURS, workingHours).length) : 0;
  const countOf = {
    profile: isEdit ? changedFormKeys.length : (form.name.trim() ? 1 : 0),
    services: serviceDiff.added.length + serviceDiff.removed.length,
    hours: hoursCount,
    pay: payCount,
  };
  const dirtySection = (id) => (countOf[id] || 0) > 0;
  const sectionsEditable = { profile: canEdit, services: canEdit && form.isServiceStaff, hours: canEdit, pay: canEditPay };

  // ── save / cancel, one section at a time ──────────────────────────────────
  const [sectionError, setSectionError] = useState(null); // { section, message }
  const fail = (section, message) => setSectionError({ section, message });
  const setFormError = (message) => (message ? fail('profile', message) : setSectionError(null));

  const handlePhotoChange = (e) => {
    const file = e.target?.files?.[0] || e; // BoardUI's FileUpload passes the File, the old input passed an event
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) { setFormError('Only JPEG, PNG, WebP, and GIF images are allowed.'); return; }
    if (file.size > 2 * 1024 * 1024) { setFormError('Image must be less than 2.0MB.'); return; }
    setPhotoFile(file); setPhotoPreview(URL.createObjectURL(file)); setSectionError(null);
  };
  // Existing staff: the header photo saves on its own (a picture is one click, not a section edit). Not while the Profile section is open: it has its own drop box.
  const setPhotoNow = async (e) => {
    const file = e.target?.files?.[0];
    if (e.target) e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) { fail('profile', 'Only JPEG, PNG, WebP, and GIF images are allowed.'); return; }
    if (file.size > 2 * 1024 * 1024) { fail('profile', 'Image must be less than 2.0MB.'); return; }
    setUploadingPhoto(true); setSectionError(null);
    try {
      const up = await uploadStaffPhoto(file);
      if (up.error) throw new Error(shown(up.error));
      const updated = await updateTherapist({ therapistId: staffId, ...(await profilePayload()), photoUrl: up.url });
      if (updated.error) throw new Error(shown(updated.error));
      await loadTherapist();
    } catch (err) { fail('profile', shown(err)); }
    setUploadingPhoto(false);
  };
  const handleRemovePhoto = () => { setPhotoFile(null); setPhotoPreview(null); setForm((f) => ({ ...f, photoUrl: '' })); };

  const cancelSection = (id) => {
    if (id === 'profile') { setForm(saved.form); setPhotoFile(null); setPhotoPreview(saved.form.photoUrl || null); }
    if (id === 'services') setTicked(new Set(saved.serviceIds));
    if (id === 'hours') setWorkingHours(saved.hours);
    if (id === 'pay') setPay(saved.pay);
    setSectionError(null);
    setEditing((e) => (e === id ? null : e));
  };

  const profilePayload = async () => {
    let photoUrl = form.photoUrl.trim();
    if (photoFile) {
      setUploadingPhoto(true);
      const up = await uploadStaffPhoto(photoFile);
      setUploadingPhoto(false);
      if (up.error) throw new Error(shown(up.error));
      photoUrl = up.url;
    }
    const phoneIssue = phoneFieldProblem({ dial: form.countryCode, national: form.phone, original: form.originalPhone });
    if (phoneIssue) throw new Error(phoneIssue);
    return {
      name: form.name.trim(),
      gender: form.gender,
      position: form.positions.length > 0 ? form.positions[0] : null,
      specialties: form.isServiceStaff ? form.specialties.split(',').map((s) => s.trim()).filter(Boolean) : [],
      isServiceStaff: form.isServiceStaff,
      showOnline: form.showOnline,
      photoUrl,
      bio: form.bio.trim(),
      experienceYears: form.experienceYears === '' ? null : parseInt(form.experienceYears, 10),
      rating: enableStaffRatings && isAdmin ? (form.rating === '' ? null : parseFloat(form.rating)) : undefined, // only admins may change a rating
      phone: phoneFieldValue({ dial: form.countryCode, national: form.phone, original: form.originalPhone }) || '',
      address: form.address.trim(),
      city: form.city.trim(),
      email: form.email.trim(),
      pronouns: form.pronouns,
    };
  };

  // Saves only the named section's data. Returns true when it went through.
  const saveSection = async (id) => {
    setSaving(true); setSectionError(null);
    try {
      if (id === 'profile') {
        if (!form.name.trim()) throw new Error(`${staffLabel} name is required.`);
        const updated = await updateTherapist({ therapistId: staffId, ...(await profilePayload()) });
        if (updated.error) throw new Error(shown(updated.error));
        await loadTherapist(); loadOverview(); loadMatrix(); loadActivity();
      } else if (id === 'services') {
        const s = await profileApi.saveTherapistServices({ therapistId: staffId, serviceIds: [...ticked] });
        if (s.error) throw new Error(shown(s.error));
        await loadMatrix(); loadActivity();
        if (s.data?.skipped?.length) throw new Error(`${s.data.skipped.length} service${s.data.skipped.length === 1 ? ' was' : 's were'} left ticked because ${firstName || 'this person'} is the only one assigned (unticking would open ${s.data.skipped.length === 1 ? 'it' : 'them'} to everyone)`);
      } else if (id === 'hours') {
        // Bookings that would fall outside the changed days (listed first; they are kept either way).
        const days = changedHourDays(saved.hours, workingHours);
        const changes = days.map((d) => workingHours.find((r) => r.dayOfWeek === d)).filter(Boolean).map((r) => hoursChange({
          dayOfWeek: r.dayOfWeek, isDayOff: r.isDayOff, start: r.startTime, end: r.endTime,
          breaks: (r.breaks || []).map((b) => ({ start: b.startTime, end: b.endTime })),
        }));
        const names = days.map((d) => DB_DOW_LABELS[d]).join(', ');
        const proceed = await confirmConflicts({ therapistId: staffId, changes, summary: `You're changing ${firstName || 'their'}${firstName ? "'s" : ''} ${names} hours.`, titleFor: (n) => `${n} upcoming booking${n === 1 ? '' : 's'} ${n === 1 ? 'falls' : 'fall'} outside the new schedule`, saveLabel: 'Save hours' });
        if (!proceed) { setSaving(false); return false; }
        const h = await upsertTherapistWorkingHours(staffId, workingHours);
        if (h.error) throw new Error(shown(h.error));
        await loadTherapist(); loadOverview(); loadActivity();
      } else if (id === 'pay') {
        const p = await setStaffCompensation({ therapistId: staffId, monthlySalary: pay.monthlySalary || 0, commissionRate: pay.commissionRate || 0, productCommissionRate: pay.productCommissionRate || 0 });
        if (p.error) throw new Error(shown(p.error));
        await loadPay(); loadEarnings(); loadActivity();
      }
      setSaving(false);
      setEditing((e) => (e === id ? null : e));
      return true;
    } catch (err) {
      setSaving(false); setUploadingPhoto(false);
      fail(id, shown(err));
      return false;
    }
  };

  // Create: everything in one go, then land on the new profile.
  const handleCreate = async () => {
    if (!form.name.trim()) { fail('profile', `${staffLabel} name is required.`); return; }
    setSaving(true); setSectionError(null);
    try {
      if (!effectiveBranchId) { setSaving(false); fail('profile', `Pick a branch for this ${staffLabel.toLowerCase()}.`); return; }
      const created = await createTherapist({ ...(await profilePayload()), branchId: effectiveBranchId });
      if (created.error) throw new Error(shown(created.error));
      const h = await upsertTherapistWorkingHours(created.data.id, workingHours);
      setSaving(false);
      if (h.error) { fail('hours', `Created, but working hours did not save: ${shown(h.error)}`); }
      setForm(EMPTY_FORM); setWorkingHours(DEFAULT_WORKING_HOURS); // nothing left to guard once it exists
      navigate(`/${orgSlug}/staff/${created.data.id}`, { replace: true });
    } catch (err) {
      setSaving(false); setUploadingPhoto(false);
      fail('profile', shown(err));
    }
  };

  // ── edit state machine ────────────────────────────────────────────────────
  const focusField = (id, field) => setTimeout(() => {
    const root = document.getElementById(`sec-${id}`);
    const wrap = field ? root?.querySelector(`[data-field="${field}"]`) : null;
    (wrap?.querySelector('input,textarea,button,select') || root?.querySelector('input,textarea'))?.focus();
  }, 60);
  const openSection = (id, field) => { setSectionError(null); setEditing(id); focusField(id, field); };
  const requestEdit = (id, field) => {
    if (tabbed && id !== current && !(isEdit && id === 'profile')) setCurrent(id);
    if (!sectionsEditable[id] || editing === id) { if (editing === id) focusField(id, field); return; }
    if (editing && dirtySection(editing)) { setAsk({ next: id, field }); return; }
    if (editing) cancelSection(editing);
    openSection(id, field);
  };

  useEffect(() => {
    if (!isEdit || !editing) return undefined;
    const onKey = (e) => {
      if (ask) return;
      if (e.key === 'Escape' && !saving) { e.preventDefault(); cancelSection(editing); }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !saving) { e.preventDefault(); saveSection(editing); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  // The leave guard covers whatever is unsaved in the open section (create mode: the whole form).
  const dirtyCount = isEdit ? (editing ? countOf[editing] || 0 : 0) : (form.name.trim() ? 1 : 0) + (hoursDirty ? 1 : 0);
  const dirty = dirtyCount > 0;
  useDirtyGuard(dirty, dirtyCount);
  const guardedNavigate = useGuardedNavigate();
  const go = (path) => guardedNavigate(path);
  const dash = (view) => `/${orgSlug}/dashboard?view=${view}`;
  const goList = () => go(dash('therapists'));

  // ── scroll spy, compact bar, click-to-scroll ──────────────────────────────
  // lg+: the shell's inner `.content-scroll` element scrolls (even while the content is still short); below lg the window does.
  const getScroller = () => {
    const el = rootRef.current?.closest('.content-scroll');
    return el && window.matchMedia('(min-width: 1024px)').matches ? el : null;
  };
  const PHONE_TOP = 48; // below lg the window scrolls under the shell's sticky h-12 header
  const spyLock = useRef(0); // a rail click scrolls smoothly; the spy stays quiet until it lands
  const sectionIds = visibleSections.map((s) => s.id);
  const tabbed = true; // one section per tab, a saved person and the new-staff form alike (like the customer profile)
  useEffect(() => {
    if (pageLoading || loadError) return undefined;
    const sc = getScroller();
    const target = sc || window;
    const spy = () => {
      if (Date.now() < spyLock.current) return;
      const top = sc ? sc.getBoundingClientRect().top : PHONE_TOP;
      const h = headerRef.current?.getBoundingClientRect();
      setCompact(!!h && h.bottom - top < 56);
      let cur = sectionIds[0];
      for (const id of sectionIds) {
        const el = document.getElementById(`sec-${id}`);
        if (el && el.getBoundingClientRect().top - top <= 140) cur = id;
      }
      const maxScroll = sc ? sc.scrollHeight - sc.clientHeight : document.documentElement.scrollHeight - window.innerHeight;
      const atEnd = maxScroll > 8 && (sc ? sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4 : window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4);
      if (atEnd) cur = sectionIds[sectionIds.length - 1];
      if (!tabbed) setCurrent(cur);
    };
    target.addEventListener('scroll', spy, { passive: true });
    window.addEventListener('resize', spy);
    spy();
    return () => { target.removeEventListener('scroll', spy); window.removeEventListener('resize', spy); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageLoading, loadError, sectionIds.join(','), overview, matrix, activity]);

  const scrollToSection = (id, smooth = true) => {
    if (tabbed) { setCurrent(id); return; }
    const el = document.getElementById(`sec-${id}`);
    if (!el) return;
    if (smooth) { setCurrent(id); spyLock.current = Date.now() + 900; setTimeout(() => window.dispatchEvent(new Event('resize')), 950); }
    const sc = getScroller();
    const behavior = smooth ? 'smooth' : 'auto';
    if (sc) sc.scrollTo({ top: sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 72, behavior });
    else window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 72 - PHONE_TOP, behavior });
  };
  const requestedSlug = idOfSlug(new URLSearchParams(location.search).get('section')) || idOfSlug(location.hash.replace('#', ''));
  const jumped = useRef(false);
  useEffect(() => {
    if (jumped.current || pageLoading || !therapist || !requestedSlug || requestedSlug === 'overview') return;
    jumped.current = true;
    setTimeout(() => scrollToSection(requestedSlug, false), 50);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageLoading, therapist, requestedSlug]);

  // A temporary transfer in its window (applied, not reverted): branch_id stays the HOME branch (ZNLY-113), the window only drives the pill.
  const activeTemp = isEdit ? transfers.find((x) => !x.isReturnLeg && !x.input.isPermanent && transferState(x.input) === 'now') : null;
  const activeTempDesc = activeTemp ? describeTransfer(activeTemp.input, { viewpoint: 'home', use24h, labels: { branch: 'branch' } }) : null;
  const visitorWindow = isVisitor ? transfers.find((x) => !x.isReturnLeg && !x.input.isPermanent && x.toBranchId === (therapist?.visitingHere?.branchId || branchId) && ['now', 'upcoming'].includes(transferState(x.input))) : null;
  const shownBranchName = isVisitor ? (visitorWindow?.input.fromBranch || (branches || []).find((b) => b.id === effectiveBranchId)?.name || '') : branchName;
  const visitorDesc = visitorWindow ? describeTransfer(visitorWindow.input, { viewpoint: 'receiving', use24h, labels: { branch: 'branch' } }) : null;

  // ── header status line ────────────────────────────────────────────────────
  const todayWeek = overview?.week?.find((d) => d.date === today);
  // The one "today" line (utils/todayStatusLine), the same wording as the Therapists list, the calendar header and Free now.
  const statusLine = todayWeek ? todayStatusLine({
    hours: todayWeek.hours || hoursFromShiftRow(null),
    attendance: todayWeek.attendanceStatus ? { status: todayWeek.attendanceStatus, checkInTime: nepalClock(todayWeek.checkInTime) || null, checkOutTime: nepalClock(todayWeek.checkOutTime) || null } : null,
    nowMin: timeToMinutes(nowTime) ?? 0,
    branchClosed: !!overview?.branchClosedToday,
    back: overview?.nextWork || null,
  }) : null;
  // A visitor reads "Visiting from <home> · until <time>" (receiving viewpoint); their own today line would come from rows we can't see.
  const visitorText = isVisitor && visitorDesc ? (visitorDesc.state === 'now' ? `Visiting ${visitorDesc.short.replace(/^From/, 'from')}` : visitorDesc.short) : null;
  const statusText = isVisitor ? visitorText : activeTempDesc ? activeTempDesc.short : statusLine ? statusLine.full : null;
  const th = todayWeek?.hours;
  const working = th && !th.isDayOff && th.startTime && th.endTime && th.source !== 'none' && !['closed', 'leave', 'off', 'absent'].includes(statusLine?.key);
  const shiftText = !activeTemp && !isVisitor && working && statusLine?.key === 'finished' && !/shift/i.test(statusText || '') ? `shift ${th.startTime.slice(0, 5)} – ${th.endTime.slice(0, 5)}` : null;
  const nextBreak = working && !activeTemp && !isVisitor ? (th.breaks || []).find((b) => String(b.endTime).slice(0, 5) > nowTime) : null;
  const breakText = nextBreak ? `${(nextBreak.name || 'break').toLowerCase()} ${String(nextBreak.startTime).slice(0, 5)} – ${String(nextBreak.endTime).slice(0, 5)}` : null;
  const checkedIn = !!todayWeek?.checkInTime && statusLine?.key !== 'finished';

  const positionText = form.positions[0] || (form.isServiceStaff ? staffLabel : `Support ${staffLabel.toLowerCase()}`);
  const savedPhoto = photoPreview || saved.form.photoUrl;
  const servicesCount = matrix ? matrix.categories.reduce((n, c) => n + c.services.filter((s) => s.openToAll || ticked.has(s.id)).length, 0) : null;
  const todayHrs = overview?.week?.find((d) => d.date === today)?.hours;
  const todayHoursText = !todayHrs ? '—' : todayHrs.isDayOff ? 'Off' : todayHrs.startTime && todayHrs.endTime ? `${String(todayHrs.startTime).slice(0, 5)}–${String(todayHrs.endTime).slice(0, 5)}` : '—';
  const displayName = isEdit ? saved.form.name : `New ${staffLabel.toLowerCase()}`;
  const dotClass = !isEdit ? 'bg-[#C9C9CE]' : therapist?.is_active === false ? 'bg-[#C9C9CE]' : checkedIn ? 'bg-[#3E9A4E]' : 'bg-[#C9C9CE]';

  const Avatar = ({ size }) => {
    const body = (
      <div className={`relative shrink-0 rounded-full bg-linear-to-br from-[#E3ECE0] to-[#CFDDCB] text-primary font-heading font-heading-semibold flex items-center justify-center ${size === 'lg' ? 'w-20 h-20 @3xl:w-24 @3xl:h-24 text-2xl ring-4 ring-background-primary-default' : 'w-[30px] h-[30px] text-xs'}`}>
        {savedPhoto ? <img src={savedPhoto} alt="" className="w-full h-full object-cover rounded-full" /> : initialsOf(form.name)}
        {isEdit && <i className={`absolute right-0 bottom-0 rounded-full ${dotClass} ${size === 'lg' ? 'w-3.5 h-3.5 right-0.5 bottom-0.5 ring-[3px] ring-white' : 'w-2 h-2 ring-2 ring-white'}`} />}
      </div>
    );
    // New staff: the round picture in the header takes the photo directly (same file checks as the Profile section's drop box).
    if (size !== 'lg' || !canEdit || (isEdit && editing === 'profile')) return body;
    return (
      <label className="relative block w-fit shrink-0 cursor-pointer rounded-full group focus-within:ring-2 focus-within:ring-border-focus-ring" aria-label={savedPhoto ? 'Change photo' : 'Add a photo'}>
        {body}
        <span aria-hidden className="absolute bottom-0 left-0 size-7 rounded-full bg-surface border border-border-button-default shadow-xs grid place-items-center text-text-secondary group-hover:text-text-primary"><Icon name="Camera" size={14} /></span>
        <input id="staff-photo-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={handlePhotoChange} className="sr-only" />
      </label>
    );
  };
  // Compact bar only; hidden on phone, where the actions leave it no room (the avatar dot and the page header carry the status).
  const StatusPill = () => statusText ? (
    <span className={`hidden sm:inline-flex min-w-0 items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${therapist?.is_active === false ? 'bg-background text-text-secondary border border-border' : 'bg-primary/10 text-primary'}`}>
      {(activeTemp || isVisitor) && therapist?.is_active !== false
        ? <Icon name="ArrowRightLeft" size={11} className="shrink-0" />
        : <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} style={statusLine && therapist?.is_active !== false ? { background: STATUS_DOT_COLOR[statusLine.dot] } : undefined} />}<span className="truncate">{therapist?.is_active === false ? 'Inactive' : statusText}</span>
    </span>
  ) : null;
  const HeaderActions = ({ small }) => isEdit ? (
    <div className="flex flex-wrap items-center justify-end gap-2 relative">
      <Button variant="outline" size="sm" iconName="Calendar" onClick={() => go(dash('calendar') + `&therapist=${staffId}`)}>{small ? <span className="hidden sm:inline">Calendar</span> : 'Calendar'}</Button>
      <Button variant="outline" size="sm" iconName="Clock" onClick={() => go(dash('attendance') + `&therapist=${staffId}`)}>{small ? <span className="hidden sm:inline">Attendance</span> : 'Attendance'}</Button>
      <Button variant="outline" size="sm" aria-label="More" onClick={() => setMenuOpen((v) => !v)}><Icon name="MoreHorizontal" size={16} /></Button>
      {menuOpen && (
        <>
          <div className="fixed inset-0 z-dropdown" onClick={() => setMenuOpen(false)} />
          <div className="absolute right-0 top-full mt-1 w-48 bg-surface border border-border rounded-spa shadow-spa-elevated z-dropdown py-1 text-sm">
            {canEdit && <Button variant="ghost" size="sm" fullWidth className="justify-start" onClick={() => { setMenuOpen(false); go(dash('roster')); }}>Open roster</Button>}
            {canTransfer && <Button variant="ghost" size="sm" fullWidth className="justify-start" data-menu-item="transfer" onClick={() => { setMenuOpen(false); if (openTransfer) setTransferPanel(true); else setTransferOpen(true); }}>{activeTemp ? 'Return now' : openTransfer ? 'Manage transfer' : 'Transfer to branch…'}</Button>}
            <Button variant="ghost" size="sm" fullWidth className="justify-start" onClick={() => { setMenuOpen(false); go(dash('therapists')); }}>Back to {staffLabel.toLowerCase()} list</Button>
          </div>
        </>
      )}
    </div>
  ) : canEdit ? (
    <div className="flex items-center gap-2">
      <Button variant="secondary" size="sm" iconName="Camera" onClick={() => document.getElementById('staff-photo-input')?.click()}>{savedPhoto ? 'Change photo' : 'Add photo'}</Button>
      {savedPhoto && <Button variant="ghost" size="sm" onClick={handleRemovePhoto}>Remove</Button>}
    </div>
  ) : null;

  // ── sections ──────────────────────────────────────────────────────────────
  const msgFor = (id) => (dirtySection(id) ? <><b className="font-semibold text-text-primary">{countOf[id]} unsaved change{countOf[id] === 1 ? '' : 's'}</b> in {TITLES[id]}</> : <>Editing <b className="font-semibold text-text-primary">{TITLES[id]}</b> · no changes yet</>);
  const isOpen = (id) => !isEdit || editing === id;
  const sectionProps = (id) => ({
    id,
    first: tabbed,
    tight: !isEdit, // the create form: nothing between the last card and the Create button
    card: !isEdit && id !== 'profile', // the create form: Services and Hours are white cards; Profile draws its own cards
    title: TITLES[id],
    editing: isEdit && editing === id,
    dimmed: isEdit && !!editing && editing !== id,
    canEdit: isEdit && sectionsEditable[id],
    onEdit: () => requestEdit(id),
    onCancel: () => cancelSection(id), onSave: () => saveSection(id), saving,
    editBar: isEdit && editing === id ? <EditBar message={msgFor(id)} onCancel={() => cancelSection(id)} onSave={() => saveSection(id)} saving={saving} /> : null,
  });
  const errorIn = (id) => sectionError?.section === id ? <div className="mt-3"><Problem message={sectionError.message} /></div> : null;
  const subs = {
    profile: 'What your team and customers see',
    services: matrix ? `${servicesCount} of ${matrix.categories.reduce((n, c) => n + c.services.length, 0)} services` : null,
    hours: 'The usual week',
    pay: canEditPay ? 'Admins only · the same numbers Payroll uses' : 'View only · the same numbers Payroll uses',
  };
  const transferLabels = { branch: (locationLabel || 'branch').toLowerCase() };
  const openTransfer = transfers.find((t) => !t.isReturnLeg && ['upcoming', 'now', 'permanent-upcoming'].includes(transferState(t.input)));
  const openTransferDesc = openTransfer ? describeTransfer(openTransfer.input, { viewpoint: 'home', use24h, labels: transferLabels }) : null;
  // The window as minutes of today (Nepal), for Today's timeline.
  const transferToday = (() => {
    const endOf = (i) => (i.reverted && i.revertedAt ? i.revertedAt : i.revertAt);
    const t = transfers.find((x) => {
      if (x.isReturnLeg || !x.input.revertAt) return false;   // upcoming (not yet applied) windows draw too
      const a = toKathmanduParts(x.input.startAt); const b = toKathmanduParts(endOf(x.input));
      return a && b && a.date <= today && b.date >= today;
    });
    if (!t) return null;
    const a = toKathmanduParts(t.input.startAt); const b = toKathmanduParts(endOf(t.input));
    const m = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
    const from = a.date < today ? '00:00' : a.time; const to = b.date > today ? '24:00' : b.time;
    return { startMin: m(from), endMin: m(to), label: t.input.toBranch || 'Away', title: describeTransfer(t.input, { viewpoint: 'home', use24h, labels: transferLabels }).sentence };
  })();
  const monthLabel = new Date(`${today}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const todayCount = (overview?.todayBookings || []).filter((b) => !['Cancelled', 'No Show'].includes(b.status)).length;
  const overviewSub = form.isServiceStaff ? `${monthLabel} · ${todayCount} booking${todayCount === 1 ? '' : 's'}` : new Date(`${today}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' }) + ' so far';

  // Same rule as the Therapists list menu: admin, or a manager for their own branch.
  const canTransfer = isEdit && therapist?.is_active !== false && (role === 'admin' || (role === 'manager' && therapist?.branch_id === profile?.branch_id));
  const profileEl = (
    <ProfileSection editing={isOpen('profile')} form={form} setForm={setForm} changed={changedFormKeys} readOnly={!canEdit} isAdmin={isAdmin} enableStaffRatings={enableStaffRatings}
      allPositionNames={allPositionNames} staffLabel={staffLabel} photoPreview={photoPreview} uploadingPhoto={uploadingPhoto}
      onPhotoChange={handlePhotoChange} onRemovePhoto={handleRemovePhoto} isCreate={!isEdit} onAdd={(field) => requestEdit('profile', field)}
      branchField={{ label: 'Branch', name: shownBranchName, value: effectiveBranchId || '', options: (branches || []).filter((b) => b.is_active !== false).map((b) => ({ value: b.id, label: b.name })),
        editable: !isEdit && role !== 'manager' && !singleBranch, onChange: setPickedBranch, onTransfer: isEdit && canTransfer && !openTransfer ? () => setTransferOpen(true) : null,
        window: isEdit && !isVisitor && openTransferDesc ? openTransferDesc.short : null,
        onReturn: isEdit && canTransfer && openTransfer ? () => setTransferPanel(true) : null, returnLabel: activeTemp ? 'Return now' : 'Manage transfer' }} />
  );
  const servicesEl = isVisitor && matrixError ? homeLine('Services') : (
    <ServicesSection editing={isOpen('services')} matrix={matrix} loading={matrixLoading} error={matrixError} onRetry={loadMatrix} tickedSet={ticked} setTicked={setTicked}
      readOnly={!canEdit} form={form} isCreate={!isEdit} staffLabel={staffLabel} />
  );
  const homeLine = (what) => <p className="text-sm text-text-secondary">{what} {shownBranchName ? `are set by ${shownBranchName}` : 'are set by the home branch'}.</p>;
  const hoursEl = isVisitor ? homeLine('Working hours') : (
    <HoursSection editing={isOpen('hours')} rows={workingHours} savedRows={isEdit ? saved.hours : DEFAULT_WORKING_HOURS} onChange={setWorkingHours} readOnly={!canEdit}
      overrides={overrides} overridesLoading={overridesLoading} overridesError={overridesError} canOpenRoster={canEdit} openRoster={() => go(dash('roster'))} isCreate={!isEdit}
      locked={!isEdit && !effectiveBranchId} />
  );

  return (
    <AppShell variant="flush" sidebar={{ userRole: role }} header={{ realtimeStatus: 'connected' }}>
      <div ref={rootRef} className="bg-surface min-h-full pb-24">
        <div>
          <HeaderSlot><PageCrumbs title={isEdit ? (saved.form.name || '…') : `Add ${staffLabel.toLowerCase()}`} /></HeaderSlot>

          {pageLoading ? <Loading /> : loadError ? <div className="mt-4"><Problem message={loadError} onRetry={loadTherapist} /></div> : (
            <>
              {isEdit ? (
                <div className="mb-4">
                  <div ref={headerRef} className="sticky top-12 lg:top-0 z-sticky-filter flex items-center justify-between gap-3 border-b border-separator-border bg-surface py-3">
                    <h1 className="sr-only">{displayName}</h1>
                    <div className="ml-auto"><HeaderActions /></div>
                  </div>
                </div>
              ) : (
              <div className="@container mt-3 mb-5 rounded-2xl border border-border-button-default bg-background-primary-default p-4 @3xl:p-5">
                <header ref={headerRef} className="flex flex-wrap items-center gap-[18px]">
                  <Avatar size="lg" />
                  <div className="flex-1 min-w-[220px]">
                    <h1 className="font-heading font-heading-semibold text-2xl text-text-primary truncate">{displayName}</h1>
                    <p className="mt-1 text-sm text-text-secondary">{[positionText, shownBranchName || 'pick a branch'].filter(Boolean).join(' · ')}</p>
                  </div>
                </header>
              </div>
              )}

              {isEdit && isVisitor && (
                <div data-visitor-banner className="mb-5 rounded-spa border border-border bg-surface px-4 py-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {visitorDesc && <TransferPill state={visitorDesc.state}>{visitorDesc.pill}</TransferPill>}
                    <span className="text-sm font-medium text-text-primary">You're viewing a visitor</span>
                    {visitorDesc && <span className="text-sm text-text-secondary">{visitorDesc.sentence}</span>}
                  </div>
                  <p className="mt-1 text-sm text-text-secondary">
                    {shownBranchName || `The home ${(locationLabel || 'branch').toLowerCase()}`} manages their hours, pay and profile. You can book {firstName || 'them'} and mark today's attendance here. To change anything else, ask the {shownBranchName || 'home'} manager.
                  </p>
                </div>
              )}

              {isEdit && !isVisitor && openTransferDesc && (
                <div data-transfer-banner className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-spa border border-border bg-surface px-4 py-3">
                  <TransferPill state={openTransferDesc.state}>{openTransferDesc.pill}</TransferPill>
                  <span className="flex-1 min-w-[200px] text-sm text-text-primary">{openTransferDesc.sentence}</span>
                  <Button variant="ghost" size="sm" onClick={() => setTransferPanel(true)}>View</Button>
                </div>
              )}

              <div className={isEdit ? 'grid grid-cols-1 gap-4 lg:grid-cols-[340px_minmax(0,1fr)] lg:items-start' : ''}>
              {isEdit && (
                <div className="flex flex-col gap-4 [&>*]:shrink-0">
                  <StaffSide
                    avatar={<Avatar size="lg" />} name={displayName}
                    statusNode={(statusText || shiftText || therapist?.is_active === false) ? (
                      <p className="flex flex-wrap items-center gap-x-2 text-body-regular text-text-secondary">
                        {statusText && (activeTemp || isVisitor) && <TransferPill state="now">{statusText}</TransferPill>}
                        {statusText && !activeTemp && !isVisitor && <span className="inline-flex items-center gap-1.5 text-body-medium text-text-primary"><span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} style={statusLine ? { background: STATUS_DOT_COLOR[statusLine.dot] } : undefined} />{statusText}</span>}
                        {shiftText && <span>· {shiftText}</span>}
                        {breakText && <span>· next break {breakText}</span>}
                        {therapist?.is_active === false && <span className="text-body-medium text-text-primary">· Inactive</span>}
                      </p>
                    ) : null}
                    rows={[['Position', positionText], ['Gender', form.gender], ['Branch', shownBranchName], ['Phone', form.phone ? `${form.countryCode} ${form.phone}` : ''], ['Email', form.email], ['Since', sinceText(therapist?.created_at)]]}
                    onEdit={canEdit ? () => requestEdit('profile') : null}
                    isServiceStaff={form.isServiceStaff} overview={overview} today={today} />
                </div>
              )}
              <div className="min-w-0">
              {tabbed && (
                <Tabs selectedKey={sectionIds.includes(current) ? current : sectionIds[0]} onSelectionChange={(k) => scrollToSection(String(k))} disabledKeys={editing ? sectionIds.filter((id) => id !== editing) : []} className="mb-4 overflow-x-auto scrollbar-hide">
                  <TabList aria-label="Profile sections">
                    {visibleSections.map((s) => <Tab key={s.id} id={s.id} count={s.id === 'services' && servicesCount != null ? servicesCount : undefined}>{s.label}</Tab>)}
                  </TabList>
                </Tabs>
              )}
              <div>

                <div className="min-w-0">
                  {isEdit && (!tabbed || current === 'overview' || !sectionIds.includes(current)) && (
                    <div id="sec-overview" data-section="overview" className={editing ? 'opacity-45 transition-opacity' : ''}>
                      <StaffOverview isServiceStaff={form.isServiceStaff} overview={overview} today={today} activityItems={activity?.items} activityLoading={activityLoading}
                        hoursText={todayHoursText} canSeePay={canSeePay} onOpenCalendar={() => go(dash('calendar') + `&therapist=${staffId}`)} onOpenBooking={setOpenBooking} />
                      {!form.isServiceStaff && (
                        <p className="mt-4 flex items-start gap-2 text-sm text-text-secondary"><Icon name="AlertTriangle" size={14} className="mt-0.5 shrink-0" />
                          <span>{firstName || 'This person'} is support staff, so bookings, revenue and commission don't apply.{canEdit && <> <LinkButton type="button" onClick={() => requestEdit('profile', 'type')} variant="primary" size="small">Make bookable</LinkButton></>}</span>
                        </p>
                      )}
                    </div>
                  )}

                  {isEdit && form.isServiceStaff && (!tabbed || current === 'today') && (
                    <Section id="today" first title="Today" sub={overviewSub} dimmed={!!editing}
                      right={<Button variant="ghost" size="sm" onClick={() => go(dash('calendar') + `&therapist=${staffId}`)}>Open calendar</Button>}>
                      <OverviewSection data={overview} loading={overviewLoading} error={overviewError} onRetry={loadOverview} today={today} nowTime={nowTime}
                        isServiceStaff attendanceRows={(attendance || []).map((r) => ({ ...r, status: r.status }))}
                        onOpenBooking={setOpenBooking} openCalendar={() => go(dash('calendar') + `&therapist=${staffId}`)} showCommission={canSeePay} transferToday={transferToday} />
                    </Section>
                  )}

                  {(!isEdit && (!tabbed || current === 'profile')) && <Section {...sectionProps('profile')} first={!isEdit || tabbed} sub={isEdit ? subs.profile : `Who this ${staffLabel.toLowerCase()} is, and what customers see when they book online.`}>
                    {profileEl}{errorIn('profile')}
                  </Section>}

                  {(form.isServiceStaff || !isEdit) && (!tabbed || current === 'services') && (
                    <Section {...sectionProps('services')} sub={isEdit ? subs.services : null}>{servicesEl}{errorIn('services')}</Section>
                  )}

                  {(!tabbed || current === 'hours') && <Section {...sectionProps('hours')} sub={subs.hours}>{hoursEl}{errorIn('hours')}</Section>}

                  {isEdit && canSeePay && (!tabbed || current === 'pay') && (
                    <Section {...sectionProps('pay')} sub={subs.pay}>
                      <PaySection editing={editing === 'pay'} pay={pay} setPay={setPay} savedPay={saved.pay} canEdit={canEditPay} loading={payLoading} error={payError} onRetry={loadPay}
                        earnings={earnings} earningsLoading={earningsLoading} earningsError={earningsError} periodMonth={periodMonth}
                        goPayroll={() => go(dash('payroll'))} canOpenPayroll={canSeePay} staffLabel={staffLabel} isServiceStaff={form.isServiceStaff} />
                      {errorIn('pay')}
                    </Section>
                  )}

                  {isEdit && !(isVisitor && attendanceError) && (!tabbed || current === 'history') && (
                    <Section id="history" first={tabbed} title="History" sub={attendance?.length ? attendanceSummary(attendance) || null : null} dimmed={!!editing}>
                      <div className="mt-4">
                        <HistorySection month={periodMonth} attendance={attendance} attendanceLoading={attendanceLoading} attendanceError={attendanceError}
                          activity={activity} activityLoading={activityLoading} activityError={activityError} onRetry={loadActivity}
                          filter={activityFilter} setFilter={setActivityFilter} hideChanges={isVisitor} canSeePay={canSeePay} firstName={firstName || `this ${staffLabel.toLowerCase()}`} openAttendance={() => go(dash('attendance') + `&therapist=${staffId}`)} />
                      </div>
                    </Section>
                  )}

                  {!isEdit && canEdit && (
                    <EditBar docked className={current === 'profile' ? 'xl:pe-[304px]' : ''} message={!effectiveBranchId ? `Pick a branch and add a name to create this ${staffLabel.toLowerCase()}` : form.name.trim() ? `New ${staffLabel.toLowerCase()}` : `Add a name to create this ${staffLabel.toLowerCase()}`} hint={false} onSave={handleCreate} saving={saving} canSave={!!form.name.trim() && !!effectiveBranchId} saveLabel={`Create ${staffLabel.toLowerCase()}`} />
                  )}
                </div>
              </div>
              </div>
              </div>
            </>
          )}
        </div>

        {ask && (
          <ConfirmDialog
            title={`Save changes to ${TITLES[editing]}?`}
            message={`You have unsaved changes. Save them before editing ${TITLES[ask.next]}, or discard them.`}
            requireReason={false} confirmVariant="primary" confirmLabel="Save" cancelLabel="Keep editing" secondaryLabel="Discard" isSubmitting={saving}
            onClose={() => setAsk(null)}
            onSecondary={() => { const n = ask; cancelSection(editing); setAsk(null); openSection(n.next, n.field); }}
            onConfirm={async () => { const n = ask; const ok = await saveSection(editing); setAsk(null); if (ok) openSection(n.next, n.field); }}
          />
        )}

        {conflictModal}

        {isEdit && (
          <Drawer isOpen={editing === 'profile'} onOpenChange={(o) => { if (!o && !saving) cancelSection('profile'); }} size="lg" placement="end">
            <DrawerHeader title="Edit profile" description={[displayName, shownBranchName].filter(Boolean).join(' · ')} />
            <DrawerBody>{profileEl}{errorIn('profile')}</DrawerBody>
            <DrawerFooter className="flex items-center justify-end gap-2">
              <span className="mr-auto text-body-regular text-text-secondary">{dirtySection('profile') ? `${countOf.profile} unsaved change${countOf.profile === 1 ? '' : 's'}` : 'No changes yet'}</span>
              <Button variant="outline" onClick={() => cancelSection('profile')} disabled={saving}>Cancel</Button>
              <Button variant="primary" onClick={() => saveSection('profile')} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
            </DrawerFooter>
          </Drawer>
        )}

        {transferPanel && openTransfer && (
          <TransferManagementModal
            variant="panel"
            therapistId={staffId}
            therapistName={displayName}
            currentBranchId={openTransfer.fromBranchId}
            use24h={use24h}
            onClose={() => setTransferPanel(false)}
            onSuccess={() => { setTransferPanel(false); loadTransfers(); loadActivity(); loadOverview(); }}
          />
        )}
        {transferOpen && therapist && (
          <TransferFromCalendarModal variant="panel" therapistId={therapist.id} therapistName={therapist.name} currentBranchId={therapist.branch_id} defaultDate={today} defaultTime=""
            onClose={() => setTransferOpen(false)} onSuccess={() => { setTransferOpen(false); loadTherapist(); loadOverview(); }} />
        )}
        <TodayBookingPanel booking={openBooking} branchId={effectiveBranchId} onClose={() => setOpenBooking(null)} onChanged={loadOverview} />
      </div>
    </AppShell>
  );
};

export default StaffDetailPage;
