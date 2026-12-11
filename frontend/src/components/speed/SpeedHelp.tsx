import OversizedImagesHelp from './OversizedImagesHelp';
import ThemeLoadHelp from './ThemeLoadHelp';

/** The "what to do about it" card for a Speed page, or nothing for a page that has none. */
export default function SpeedHelp({ route }: { route: string }) {
  if (route === 'speed/image-weight') return <OversizedImagesHelp />;
  if (route === 'speed/app-bloat') return <ThemeLoadHelp area="app-bloat" />;
  if (route === 'speed/theme-weight') return <ThemeLoadHelp area="theme-weight" />;
  return null;
}

export const hasSpeedHelp = (route: string) => ['speed/image-weight', 'speed/app-bloat', 'speed/theme-weight'].includes(route);
