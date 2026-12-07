// The planner's Sync tab frames this page with ?embedded=1: it then drops its own header and follows the active tab.
const EMBEDDED = /[?&]embedded=1(?:&|$)/.test(globalThis.location?.search || '');
if (EMBEDDED) {
  document.documentElement.classList.add('embedded');
  const theme = /[?&]theme=(dark|light)(?:&|$)/.exec(location.search)?.[1];
  if (theme) document.documentElement.dataset.theme = theme;
}
// The Spectrum logo button opens this page as a small window with ?tabId=N when Chrome will not open the side panel;
// it then works on that Spectrum tab rather than on whichever tab is active.
const TARGET_TAB = Number(/[?&]tabId=(\d+)(?:&|$)/.exec(globalThis.location?.search || '')?.[1]) || null;
document.addEventListener('DOMContentLoaded', async () => {
  'use strict';
  const el = id => document.getElementById(id);
  const controls = [...document.querySelectorAll('[data-control]')];
  let activeTab = null, isSpectrum = false, contextReady = false, status = null, busy = true, resultMessage = '';
  const showMessage = message => { el('sync-status').textContent = String(message || '').slice(0, 240); };
  const request = async message => {
    const result = await chrome.runtime.sendMessage({ ...message, tabId: activeTab?.id });
    if (!result?.ok) throw Object.assign(new Error(result?.error?.message || 'Refresh Spectrum and open UmSpec again.'), { code: result?.error?.code });
    return result.data;
  };
  async function refreshContext() {
    contextReady = false;
    let response;
    try { response = await chrome.tabs.sendMessage(activeTab.id, { type: 'UMSPEC_REFRESH_STATUS' }); }
    catch { throw new Error('Refresh Spectrum to load the updated UmSpec extension.'); }
    if (!response?.ok) throw Object.assign(new Error(response?.error?.message || 'Refresh Spectrum to confirm your account.'), { code: response?.error?.code });
    contextReady = true;
  }
  function selectTab(tab, focus = false) {
    const group = tab.getAttribute('data-tab-group');
    for (const other of document.querySelectorAll('[data-tab-group="' + group + '"]')) {
      const selected = other === tab;
      other.setAttribute('aria-selected', String(selected));
      other.tabIndex = selected ? 0 : -1;
      el(other.getAttribute('aria-controls')).hidden = !selected;
    }
    if (focus) tab.focus();
  }
  for (const tab of document.querySelectorAll('[role="tab"]')) {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', event => {
      const tabs = [...document.querySelectorAll('[data-tab-group="' + tab.getAttribute('data-tab-group') + '"]')];
      const index = tabs.indexOf(tab);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 :
        event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : null;
      if (next !== null) { event.preventDefault(); selectTab(tabs[next], true); }
    });
  }
  function render() {
    for (const control of controls) control.disabled = true;
    el('action-btn').disabled = !activeTab;
    el('action-label').textContent = isSpectrum ? 'Open courses' : 'Open Spectrum';
    if (busy) return;
    const settings = status?.settings || {}, features = status?.account?.features || [];
    const available = Boolean(isSpectrum && contextReady && status?.bindingHash);
    const drive = features.includes('drive'), calendar = features.includes('calendar');
    el('status-title').textContent = available ? 'Spectrum is ready' : isSpectrum ? 'Confirm your Spectrum session' : 'Open Spectrum to begin';
    el('status-desc').textContent = isSpectrum ? available ? 'Choose courses, save files and manage dates.' : 'Open courses to sign in and choose your files.' : 'Your course files stay a click away.';
    el('status-indicator').classList.toggle('active', available);
    // One-click setup until courses are chosen and both Google services are connected.
    const setUp = drive && calendar && settings.courseIds?.length > 0 && Boolean(settings.archiveId);
    el('setup-card').hidden = !available || !status?.configured || setUp;
    el('setup-sync').disabled = !available || !status?.configured;
    el('drive-settings').disabled = false;
    el('drive-settings').hidden = drive;
    el('google-setup').disabled = false;
    for (const input of document.querySelectorAll('[name="destination"]')) {
      input.checked = input.value === (settings.mode || 'zip');
      input.disabled = !available || (input.value === 'drive' && !drive);
    }
    el('destination-hint').textContent = settings.mode === 'drive' ? 'New and changed files go to your UM Spec folder.' : 'Download one ZIP. A Google account is optional.';
    el('archive-name').value = settings.archiveId || '';
    el('archive-name').disabled = !available;
    el('download-videos').checked = settings.videoPolicy === 'include';
    el('download-videos').disabled = !available;
    el('auto-sync').checked = Boolean(settings.autoSync);
    el('auto-sync').disabled = !available || !drive || !(status?.syncTimes?.drive?.lastSuccessfulSyncAt || status?.syncTimes?.drive?.lastCompletedSyncAt);
    el('auto-sync-hint').textContent = el('auto-sync').disabled ? 'Available after your first successful Drive sync.' : 'Checks on page visits, at most once every 15 minutes.';
    el('calendar-enabled').checked = Boolean(settings.calendarEnabled);
    el('calendar-enabled').disabled = !available || !calendar;
    const reminders = (settings.reminderMinutes || []).join(',');
    const custom = !['1440,60', '1440', '60', ''].includes(reminders);
    el('custom-reminders').hidden = !custom;
    if (custom) { el('custom-reminders').value = reminders; el('custom-reminders').textContent = 'Custom: ' + reminders + ' minutes before'; }
    el('calendar-reminders').value = reminders;
    el('calendar-reminders').disabled = !available;
    el('announcement-scanning').checked = Boolean(settings.announcementScanning);
    el('announcement-scanning').disabled = !available;
    el('account-email').textContent = status?.account?.email || 'Not connected';
    el('connect-drive-label').textContent = drive ? 'Drive connected' : 'Connect Drive';
    el('connect-calendar-label').textContent = calendar ? 'Calendar connected' : 'Connect Google Calendar';
    el('connect-drive').disabled = !available || !status?.configured || drive;
    el('connect-calendar').disabled = !available || !status?.configured || calendar;
    el('disconnect-google').disabled = !available || !status?.account;
    const canSync = available && settings.courseIds?.length > 0 && ((settings.mode === 'drive' && drive) || (settings.calendarEnabled && calendar) || settings.announcementScanning);
    el('sync-now').hidden = !canSync;
    el('sync-now').disabled = !canSync;
    el('selected-course-count').textContent = available ? String(settings.courseIds?.length || 0) : '—';
    const reviews = status?.candidates?.length || 0;
    el('home-summary').textContent = reviews ? reviews + (reviews === 1 ? ' announcement date needs' : ' announcement dates need') + ' review in Open courses.' :
      settings.calendarEnabled ? 'Review announcement dates in Open courses.' : settings.courseIds?.length ? 'Open courses to review or change your selection.' : 'Choose your courses before saving files.';
  }
  function normalMessage() {
    if (!isSpectrum) return 'Open Spectrum to use your saved preferences.';
    if (!status?.bindingHash) return 'Open courses to confirm your Spectrum account. ZIP remains available.';
    if (status.job?.error) return status.job.error.message;
    if (status.calendarJob?.error) return status.calendarJob.error.message;
    return status.configured ? 'Preferences save automatically.' : 'Google setup is required for Drive and Calendar. ZIP and local review are available.';
  }
  async function action(task) {
    if (busy) return;
    busy = true; render();
    let errorMessage = '';
    try { const data = await task(); if (data) status = data; }
    catch (error) {
      errorMessage = error.message;
      try { status = await request({ type: 'GET_STATUS' }); } catch { status = null; }
    } finally { busy = false; render(); showMessage(errorMessage || resultMessage || normalMessage()); resultMessage = ''; }
  }
  async function save(settings) {
    const data = await request({ type: 'SAVE_SETTINGS', settings });
    if (isSpectrum) await refreshContext();
    return data;
  }
  for (const input of document.querySelectorAll('[name="destination"]')) input.addEventListener('change', () => action(() => save({ mode: input.value })));
  for (const [id, setting] of [['auto-sync', 'autoSync'], ['calendar-enabled', 'calendarEnabled'], ['announcement-scanning', 'announcementScanning']]) {
    el(id).addEventListener('change', () => action(() => save({ [setting]: el(id).checked })));
  }
  el('download-videos').addEventListener('change', () => action(() => save({ videoPolicy: el('download-videos').checked ? 'include' : 'links' })));
  el('archive-name').addEventListener('change', () => action(() => save({ archiveId: el('archive-name').value })));
  el('calendar-reminders').addEventListener('change', () => action(() => save({ reminderMinutes: el('calendar-reminders').value ? el('calendar-reminders').value.split(',').map(Number) : [] })));
  for (const feature of ['drive', 'calendar']) el('connect-' + feature).addEventListener('click', () => action(async () => {
    const allowed = await chrome.permissions.request({ origins: ['https://www.googleapis.com/*'] });
    if (!allowed) throw new Error('Google access was not granted. ZIP remains available.');
    const data = await request({ type: 'CONNECT_GOOGLE', feature });
    await refreshContext();
    return data;
  }));
  // Set up and sync: Google sign-in for Drive and Calendar on one screen (only from this trusted page), then the
  // Spectrum tab picks this semester's courses and a folder, refreshes the planner and runs the first sync.
  el('setup-sync').addEventListener('click', () => action(async () => {
    const features = status?.account?.features || [];
    if (!features.includes('drive') || !features.includes('calendar')) {
      const allowed = await chrome.permissions.request({ origins: ['https://www.googleapis.com/*'] });
      if (!allowed) throw new Error('Google access was not granted. ZIP remains available.');
      showMessage('Choose your Google account and allow Drive and Calendar…');
      await request({ type: 'CONNECT_GOOGLE', feature: 'all' });
      await refreshContext();
    }
    showMessage('Setting up and syncing. The first sync can take a few minutes; keep the Spectrum tab open.');
    let result;
    try { result = await chrome.tabs.sendMessage(activeTab.id, { type: 'UMSPEC_QUICK_SETUP' }); }
    catch { throw new Error('Refresh the Spectrum tab, then choose Set up and sync again.'); }
    if (!result?.ok) throw new Error(result?.text || 'Setup did not finish. Try again.');
    resultMessage = result.text;
    return request({ type: 'GET_STATUS' });
  }));
  el('disconnect-google').addEventListener('click', () => action(async () => {
    const data = await request({ type: 'DISCONNECT_GOOGLE' });
    if (isSpectrum) await refreshContext();
    return data;
  }));
  el('drive-settings').addEventListener('click', () => { selectTab(el('tab-settings')); selectTab(el('tab-account'), true); });
  el('google-setup').addEventListener('click', () => action(async () => { await chrome.tabs.create({ url: chrome.runtime.getURL('setup/google.html') }); }));
  const openFullDashboard = () => {
    if (chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
    else chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html') });
  };
  el('open-options-page')?.addEventListener('click', openFullDashboard);
  el('btn-open-options-dashboard')?.addEventListener('click', openFullDashboard);
  el('action-btn').addEventListener('click', async () => {
    if (!activeTab) return;
    el('action-btn').disabled = true;
    try {
      if (isSpectrum) await chrome.scripting.executeScript({ target: { tabId: activeTab.id }, func: () => {
        // The floating button now syncs, so the course dialog is opened directly.
        const exporter = globalThis.UmSpecExporter;
        if (!exporter?.openModal) throw new Error('Refresh Spectrum to load UmSpec.');
        exporter.openModal();
      } });
      else await chrome.tabs.create({ url: 'https://spectrum.um.edu.my/my/' });
      if (!EMBEDDED) window.close();
    } catch (error) { showMessage(error.message); }
    finally { render(); }
  });
  el('sync-now').addEventListener('click', () => action(async () => {
    await chrome.tabs.sendMessage(activeTab.id, { type: 'UMSPEC_SYNC_NOW' });
    if (!EMBEDDED) window.close();
  }));
  let loading = 0;
  async function loadContext() {
    const run = ++loading;
    busy = true; isSpectrum = false; contextReady = false; render();
    try {
      if (TARGET_TAB) activeTab = await chrome.tabs.get(TARGET_TAB).catch(() => null);
      else [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      try { isSpectrum = new URL(activeTab?.url).origin === 'https://spectrum.um.edu.my'; } catch {}
      render();
      if (isSpectrum) await refreshContext();
      const next = await request({ type: 'GET_STATUS' });
      if (run !== loading) return;
      status = next;
      showMessage(normalMessage());
    } catch (error) { if (run === loading) showMessage(error.message); }
    finally { if (run === loading) { busy = false; render(); } }
  }
  render();
  await loadContext();
  if (EMBEDDED) {
    // A side panel stays open while the student moves between tabs, so it re-reads the tab it sits beside.
    let timer = 0;
    const later = () => { clearTimeout(timer); timer = setTimeout(loadContext, 300); };
    chrome.tabs.onActivated.addListener(later);
    chrome.tabs.onUpdated.addListener((tabId, info, tab) => { if (tab.active && (info.status === 'complete' || info.url)) later(); });
  }
});
