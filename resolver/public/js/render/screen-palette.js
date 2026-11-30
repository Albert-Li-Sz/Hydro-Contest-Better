export const screenPalette = Object.freeze({
  background: '#0b1422',
  surface: '#142238',
  surfaceAlt: '#192c45',
  border: '#38516e',
  text: '#f4f7fc',
  secondary: '#b8c9df',
  accent: '#6de3da',
  focus: '#ffe296',
  gold: '#f4ce74',
  silver: '#ccd9e9',
  bronze: '#e1a781',
  passed: '#81e6ac',
  failed: '#ffaaaa',
  pending: '#f8d682',
  unattempted: '#a6b8cf',
  firstSolve: '#8af4e1',
  series: Object.freeze(['#79aef8', '#81e6ac', '#e5a8fb', '#f8d682', '#75dae9']),
});

export const screenResult = Object.freeze({
  solved: { label: '通过', mark: '✓', color: screenPalette.passed },
  failed: { label: '未通过', mark: '×', color: screenPalette.failed },
  pending: { label: '待公开', mark: '…', color: screenPalette.pending },
  unattempted: { label: '未尝试', mark: '·', color: screenPalette.unattempted },
  first: { label: '首解', mark: '★', color: screenPalette.firstSolve },
});
