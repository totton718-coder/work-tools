// 모든 도구가 함께 쓰는 내 정보(부서·직급·이름). 각 PC 브라우저에 저장.
// 사용: <script src="../../common/profile.js"></script> 후 WorkProfile.get() / WorkProfile.set({dept,rank,name})
window.WorkProfile = {
  KEY: 'work_profile',
  get() {
    try {
      const p = JSON.parse(localStorage.getItem(this.KEY) || 'null');
      if (p) return { dept: p.dept || '', rank: p.rank || '', name: p.name || '' };
      // 예전 서류 서명 도구에 입력해 둔 값이 있으면 가져옴
      const o = k => localStorage.getItem('sigtool_' + k) || '';
      if (o('name')) return { dept: o('org'), rank: o('rank'), name: o('name') };
    } catch (e) {}
    return { dept: '', rank: '', name: '' };
  },
  set(p) {
    try { localStorage.setItem(this.KEY, JSON.stringify({ dept: (p.dept || '').trim(), rank: (p.rank || '').trim(), name: (p.name || '').trim() })); } catch (e) {}
  },
  isSet() { return !!this.get().name; }
};
