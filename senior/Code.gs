/**
 * 그림 자랑방 — 구글 Apps Script 백엔드
 * 사진은 구글드라이브 '그림자랑방' 폴더에, 수강생·작품 기록은 구글시트에 저장합니다.
 *
 * 처음 한 번:
 *  1) 위 메뉴에서 함수 'setup' 선택 → ▶ 실행 → 권한 허용
 *  2) 배포 → 새 배포 → 유형: 웹 앱 / 실행 계정: 나 / 액세스 권한: 모든 사용자 → 배포
 *  3) 나온 웹 앱 주소(https://script.google.com/macros/s/.../exec)를 선생님 화면 설정에 넣기
 *  (선택) 생신 알림 메일: 함수 'installBirthdayAlert' 한 번 실행
 */

const PROP = PropertiesService.getScriptProperties();
const TZ = 'Asia/Seoul';
const DEFAULT_CLASSES = ['주안노인문화센터', '검단근로자복합문화센터'];

const H_MEMBER = ['회원번호', '이름', '전화번호', '반', '가입일', '최근 접속', '생년월일', '메모'];
const H_WORK = ['작품번호', '올린 때', '회원번호', '이름', '반', '한마디', '파일ID', '박수', '숨김(Y)'];
const H_CLASS = ['반 이름', '표시 순서', '메모'];

/* ───────── 처음 설정 ───────── */
function setup() {
  let folderId = PROP.getProperty('FOLDER_ID');
  if (!folderId) {
    folderId = DriveApp.createFolder('그림자랑방').getId();
    PROP.setProperty('FOLDER_ID', folderId);
  }
  const folder = DriveApp.getFolderById(folderId);
  let sheetId = PROP.getProperty('SHEET_ID');
  if (!sheetId) {
    const created = SpreadsheetApp.create('그림자랑방 수강생·작품');
    DriveApp.getFileById(created.getId()).moveTo(folder);
    sheetId = created.getId();
    PROP.setProperty('SHEET_ID', sheetId);
  }
  if (!PROP.getProperty('SECRET')) PROP.setProperty('SECRET', Utilities.getUuid());

  const ss = SpreadsheetApp.openById(sheetId);
  const m = ensureSheet_(ss, '수강생', H_MEMBER);
  m.getRange('C:C').setNumberFormat('@');
  m.getRange('G:G').setNumberFormat('@');
  ensureSheet_(ss, '작품', H_WORK);
  const c = ensureSheet_(ss, '반', H_CLASS);
  if (c.getLastRow() < 2) {
    c.getRange(2, 1, DEFAULT_CLASSES.length, 2).setValues(DEFAULT_CLASSES.map((n, i) => [n, i + 1]));
  }
  ['시트1', 'Sheet1'].forEach(n => {
    const s = ss.getSheetByName(n);
    if (s && ss.getSheets().length > 1) ss.deleteSheet(s);
  });
  Logger.log('✅ 준비 완료');
  Logger.log('시트: ' + ss.getUrl());
  Logger.log('사진 폴더: ' + folder.getUrl());
}

function ensureSheet_(ss, name, headers) {
  let s = ss.getSheetByName(name);
  if (!s) s = ss.insertSheet(name);
  if (s.getLastRow() === 0) {
    s.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#FFD3DF');
    s.setFrozenRows(1);
  }
  return s;
}

/* ───────── 요청 처리 ───────── */
function doGet(e) { return route_((e && e.parameter) || {}); }
function doPost(e) {
  let p = {};
  try { p = JSON.parse(e.postData.contents); } catch (_) {}
  return route_(p);
}

function route_(p) {
  try {
    let r;
    switch (p.action) {
      case 'classes': r = { classes: getClasses_() }; break;
      case 'login': r = login_(p); break;
      case 'list': r = list_(p); break;
      case 'upload': r = upload_(p); break;
      case 'clap': r = clap_(p); break;
      case 'hide': r = hideMine_(p); break;
      default: throw new Error('알 수 없는 요청이에요.');
    }
    return out_(Object.assign({ ok: true }, r));
  } catch (err) {
    return out_({ ok: false, error: String((err && err.message) || err) });
  }
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function ss_() { return SpreadsheetApp.openById(PROP.getProperty('SHEET_ID')); }
function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'); }
function cleanName_(s) { return String(s || '').replace(/\s+/g, '').slice(0, 20); }
function cleanPhone_(s) { return String(s || '').replace(/\D/g, ''); }
function fmtPhone_(d) { return d.length === 11 ? d.replace(/(\d{3})(\d{4})(\d{4})/, '$1-$2-$3') : d.replace(/(\d{3})(\d{3})(\d{4})/, '$1-$2-$3'); }

/* 생년월일: 1955-03-15 또는 1955-03-15 (음력) */
function cleanBirth_(b, lunar) {
  const m = String(b || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const y = +m[1], mo = +m[2], d = +m[3];
  const dt = new Date(y, mo - 1, d);
  const isLunar = lunar === true || lunar === 'true';
  const ok = isLunar ? (mo >= 1 && mo <= 12 && d >= 1 && d <= 30) : (dt.getMonth() === mo - 1 && dt.getDate() === d);
  if (y < 1920 || !ok) return '';
  return m[0] + (isLunar ? ' (음력)' : '');
}

function token_(id) {
  const sig = Utilities.computeHmacSha256Signature(id, PROP.getProperty('SECRET'));
  return Utilities.base64EncodeWebSafe(sig).slice(0, 24);
}

function getClasses_() {
  const v = ss_().getSheetByName('반').getDataRange().getValues().slice(1)
    .filter(r => String(r[0]).trim());
  v.sort((a, b) => (Number(a[1]) || 999) - (Number(b[1]) || 999));
  return v.map(r => String(r[0]).trim());
}

/* 이름 + 전화번호로 들어오기 (처음이면 가입) */
function login_(p) {
  const name = cleanName_(p.name);
  const phone = cleanPhone_(p.phone);
  if (name.length < 2) throw new Error('이름을 적어 주세요.');
  if (!/^01\d{8,9}$/.test(phone)) throw new Error('휴대폰 번호를 다시 확인해 주세요.');
  const birth = cleanBirth_(p.birth, p.lunar);

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = ss_().getSheetByName('수강생');
    const rows = sh.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      if (cleanPhone_(rows[i][2]) === phone) {
        if (cleanName_(rows[i][1]) !== name) {
          throw new Error('이 번호는 다른 이름으로 등록되어 있어요. 선생님께 말씀해 주세요.');
        }
        sh.getRange(i + 1, 6).setValue(now_());
        if (birth && !String(rows[i][6] || '').trim()) sh.getRange(i + 1, 7).setValue(birth);
        let cls = String(rows[i][3] || '');
        if (!cls && p.cls) { cls = String(p.cls); sh.getRange(i + 1, 4).setValue(cls); }
        const id = String(rows[i][0]);
        return { member: { id, name: String(rows[i][1]), cls }, token: token_(id), isNew: false };
      }
    }
    if (!p.consent) throw new Error('처음 오셨네요! 아래 동의 칸에 체크해 주세요.');
    const classes = getClasses_();
    const cls = String(p.cls || '');
    if (!cls || classes.indexOf(cls) < 0) throw new Error('다니시는 반을 골라 주세요.');
    if (!birth) throw new Error('생년월일을 적어 주세요.');
    const id = 'M' + ('000' + rows.length).slice(-4);
    sh.appendRow([id, name, fmtPhone_(phone), cls, now_(), now_(), birth, '']);
    return { member: { id, name, cls }, token: token_(id), isNew: true };
  } finally {
    lock.releaseLock();
  }
}

function memberOf_(p) {
  if (!p.member || p.token !== token_(String(p.member))) throw new Error('다시 들어와 주세요. (로그인 만료)');
  const rows = ss_().getSheetByName('수강생').getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(p.member)) return { id: String(rows[i][0]), name: String(rows[i][1]), cls: String(rows[i][3] || '') };
  }
  throw new Error('등록 정보를 찾을 수 없어요. 선생님께 말씀해 주세요.');
}

/* 작품 목록: scope = class | all | mine */
function list_(p) {
  const rows = ss_().getSheetByName('작품').getDataRange().getValues().slice(1);
  const scope = p.scope || 'all';
  const offset = Number(p.offset) || 0;
  const size = Math.min(Number(p.size) || 40, 100);
  let v = rows.filter(r => r[0] && String(r[8]).toUpperCase() !== 'Y');
  if (scope === 'class') v = v.filter(r => String(r[4]) === String(p.cls || ''));
  if (scope === 'mine') v = v.filter(r => String(r[2]) === String(p.member || ''));
  v.reverse();
  const works = v.slice(offset, offset + size).map(r => ({
    id: String(r[0]), at: String(r[1]), member: String(r[2]), name: String(r[3]),
    cls: String(r[4]), caption: String(r[5] || ''), fileId: String(r[6]), claps: Number(r[7]) || 0
  }));
  return { works, total: v.length };
}

/* 사진 올리기 */
function upload_(p) {
  const me = memberOf_(p);
  const m = String(p.image || '').match(/^data:image\/(jpeg|png);base64,(.+)$/);
  if (!m) throw new Error('사진을 읽을 수 없어요. 다시 골라 주세요.');
  const bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > 8 * 1024 * 1024) throw new Error('사진이 너무 커요.');

  const root = DriveApp.getFolderById(PROP.getProperty('FOLDER_ID'));
  const sub = me.cls || '반 미정';
  const it = root.getFoldersByName(sub);
  const folder = it.hasNext() ? it.next() : root.createFolder(sub);
  const stamp = Utilities.formatDate(new Date(), TZ, 'yyyyMMdd_HHmmss');
  const file = folder.createFile(Utilities.newBlob(bytes, 'image/' + m[1], `${stamp}_${me.name}.${m[1] === 'png' ? 'png' : 'jpg'}`));
  try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (_) {}

  const caption = String(p.caption || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const id = 'W' + stamp + Math.floor(Math.random() * 90 + 10);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    ss_().getSheetByName('작품').appendRow([id, now_(), me.id, me.name, me.cls, caption, file.getId(), 0, '']);
  } finally { lock.releaseLock(); }
  return { work: { id, at: now_(), member: me.id, name: me.name, cls: me.cls, caption, fileId: file.getId(), claps: 0 } };
}

/* 박수 👏 */
function clap_(p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = ss_().getSheetByName('작품');
    const ids = sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(p.id)) {
        const cell = sh.getRange(i + 2, 8);
        const n = (Number(cell.getValue()) || 0) + 1;
        cell.setValue(n);
        return { claps: n };
      }
    }
    throw new Error('그림을 찾을 수 없어요.');
  } finally { lock.releaseLock(); }
}

/* 내 그림 내리기 (파일은 지우지 않고 숨김 표시만) */
function hideMine_(p) {
  const me = memberOf_(p);
  const sh = ss_().getSheetByName('작품');
  const rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(p.id)) {
      if (String(rows[i][2]) !== me.id) throw new Error('내 그림만 내릴 수 있어요.');
      sh.getRange(i + 1, 9).setValue('Y');
      return { hidden: true };
    }
  }
  throw new Error('그림을 찾을 수 없어요.');
}

/* ───────── 생신 알림 (선택) ─────────
 * '수강생' 시트의 '생년월일' 칸(1955-03-15 또는 3/15)을 보고,
 * 매일 아침 8시에 오늘 생신인 분과 3일 뒤 생신인 분을 메일로 알려 드려요.
 * '(음력)'이라고 적힌 분은 양력 날짜와 맞지 않아서 메일 맨 아래 '음력 생신' 목록에 따로 적어 드려요.
 */
function installBirthdayAlert() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'birthdayAlert')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('birthdayAlert').timeBased().everyDays(1).atHour(8).inTimezone(TZ).create();
  Logger.log('✅ 생신 알림을 켰어요. 매일 아침 8시에 확인합니다.');
}

function birthdayAlert() {
  const md = d => Utilities.formatDate(d, TZ, 'M/d');
  const today = md(new Date());
  const soon = md(new Date(Date.now() + 3 * 864e5));
  const rows = ss_().getSheetByName('수강생').getDataRange().getValues().slice(1);
  const hit = { today: [], soon: [] }, lunarList = [];
  rows.forEach(r => {
    if (String(r[6]).indexOf('음력') >= 0) { lunarList.push(`${r[1]} 님 ${r[6]}`); return; }
    const b = birthday_(r[6]);
    if (!b) return;
    const line = `${r[1]} 님 (${r[3]}) ${r[2]}`;
    if (b === today) hit.today.push(line);
    if (b === soon) hit.soon.push(line);
  });
  if (!hit.today.length && !hit.soon.length) return;
  let body = '';
  if (hit.today.length) body += `🎂 오늘(${today}) 생신\n- ${hit.today.join('\n- ')}\n\n`;
  if (hit.soon.length) body += `🎁 3일 뒤(${soon}) 생신\n- ${hit.soon.join('\n- ')}\n`;
  if (lunarList.length) body += `\n🌙 음력 생신 (날짜를 직접 확인해 주세요)\n- ${lunarList.join('\n- ')}\n`;
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '[그림 자랑방] 수강생 생신 알림', body);
}

function birthday_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'M/d');
  const n = String(v || '').match(/\d+/g);
  if (!n || n.length < 2) return '';
  const mo = Number(n[n.length - 2]), d = Number(n[n.length - 1]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  return mo + '/' + d;
}
