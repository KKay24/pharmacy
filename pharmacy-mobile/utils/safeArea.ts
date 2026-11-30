import { Edge } from 'react-native-safe-area-context';

/** Safe-area edges for screens rendered below an Expo Router stack header. */
export const STACK_CONTENT_EDGES: Edge[] = ['bottom', 'left', 'right'];

/** Safe-area edges for headerless tab screens (bottom inset is owned by the tab bar). */
export const TAB_SCREEN_EDGES: Edge[] = ['top', 'left', 'right'];

/** Safe-area edges for headerless full-screen routes (e.g., auth/login). */
export const FULL_SCREEN_EDGES: Edge[] = ['top', 'bottom', 'left', 'right'];
