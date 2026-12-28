import { prepareOffline } from '../src/offline';

document.querySelector('#build')!.textContent = `Built ${__BUILD__}`;
void prepareOffline().then((ready) => {
  document.querySelector('#offline')!.textContent = ready
    ? 'Ready for flight mode.'
    : 'Not ready for flight mode. Open this page once with a connection.';
});
