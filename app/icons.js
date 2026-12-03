const paths = {
  camera: '<path d="M3 7.5h4l1.7-2.7h6.6L17 7.5h4v12H3z"/><circle cx="12" cy="13" r="3.2"/>',
  arrow: '<path d="M3 12h16m-6-6 6 6-6 6"/>',
  full: '<path d="M8.5 4H4v4.5M15.5 4H20v4.5M20 15.5V20h-4.5M8.5 20H4v-4.5"/>',
  info: '<circle cx="12" cy="12" r="8.4"/><path d="M12 11v5m0-9v.4"/>',
  mute: '<path d="M3 9h4l5-4v14l-5-4H3zm13 1 5 5m0-5-5 5"/>',
  volume: '<path d="M3 9h4l5-4v14l-5-4H3zm12-1c2 2 2 6 0 8m3-11c4 4 4 10 0 14"/>',
  sun: '<path d="M1 17h22M3 20h18m-15-6a6 6 0 0 1 12 0M12 2v3M3 6l2 2m14 0 2-2M1 12l3 .5m16 0 3-.5"/>',
};
export function icon(name) {
  return (
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    paths[name] +
    '</svg>'
  );
}
export function decorate() {
  document
    .querySelectorAll('[data-icon]')
    .forEach((el) => (el.innerHTML = icon(el.getAttribute('data-icon'))));
  document.querySelector('.weather').innerHTML = icon('sun');
  const arms = Array.from(
    { length: 6 },
    (_, i) =>
      '<path transform="rotate(' +
      i * 60 +
      ' 18 18)" d="M18 18V2m0 10-4-3m4 3 4-3m-4-2-2.5-2m2.5 2 2.5-2"/>',
  ).join('');
  document.querySelector('.crystal').innerHTML =
    '<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round">' +
    arms +
    '</svg>';
}
