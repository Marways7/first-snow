import { resourceUrl } from './resources.js';
import '../app/main.js';

document.documentElement.style.setProperty(
  '--courtyard-photo',
  `url("${resourceUrl('/assets/courtyard.webp')}")`,
);
document.querySelector('#details a').setAttribute('href', resourceUrl('/assets/来源.txt'));
