import interact from '@interactjs/interact'
import autoStart from '@interactjs/auto-start/base'

// WindowFrame only needs pointer-down/move auto-start. Hold gestures and axis
// helpers are unused, so avoid registering those optional interact.js plugins.
interact.use(autoStart)
