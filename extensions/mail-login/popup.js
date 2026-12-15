const $ = id => document.getElementById(id);
const send = m => chrome.runtime.sendMessage(m);

async function load() {
  const s = await send({ t: 'status' });
  $('id').value = s.id;
  $('on').checked = s.on;
  $('cur').textContent = s.has ? `저장됨: ${s.id}` : '저장된 계정 없음';
}
$('save').onclick = async () => {
  const id = $('id').value.trim(), pw = $('pw').value;
  if (!id || !pw) { $('msg').textContent = '아이디·비밀번호 입력'; return; }
  await send({ t: 'save', id, pw });
  $('pw').value = '';
  $('msg').textContent = '저장 완료';
  load();
};
$('clear').onclick = async () => {
  await send({ t: 'clear' });
  $('id').value = ''; $('pw').value = '';
  $('msg').textContent = '삭제 완료';
  load();
};
$('on').onchange = async () => { await send({ t: 'toggle', on: $('on').checked }); $('msg').textContent = $('on').checked ? '켜짐' : '꺼짐'; };
$('open').onclick = () => chrome.tabs.create({ url: 'https://mail.sisul.or.kr/' });
load();
