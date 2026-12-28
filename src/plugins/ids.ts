export { availablePanelIds, type PanelId } from './routes'

export const availableHomeWidgetIds = ['todo-summary', 'countdown-summary', 'notes-summary', 'calendar-summary', 'weather-summary', 'focus-timer-summary', 'bookmarks-summary', 'history-summary', 'habits-summary', 'news-summary', 'top-sites-summary', 'clock-summary'] as const

export type HomeWidgetId = typeof availableHomeWidgetIds[number]
