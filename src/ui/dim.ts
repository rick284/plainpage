import { night } from '../ink/dim';
import { recall, remember } from './context';

/** Lowers the paper on this device's screen. Nothing saved, sent or seen on the other device changes. */
export function setDim(on: boolean): void {
  night.on = on;
  document.documentElement.classList.toggle('dim', on);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', on ? night.paper : '#F6F3EA');
  remember('dim', on);
}
export const startDim = (): void => { if (recall('dim', false)) setDim(true); };
