// Combined 16 x 18 touch monitor and MNIST inference firmware for micro:bit V2.
// Wiring (1 kΩ series protection): X1=P0, X2=P8, Y1=P1, Y2=P14.

const X1_ANALOG = AnalogPin.P0
const X1_DIGITAL = DigitalPin.P0
const X2 = DigitalPin.P8
const Y1_ANALOG = AnalogPin.P1
const Y1_DIGITAL = DigitalPin.P1
const Y2 = DigitalPin.P14
const X_RAW_MIN = 55
const X_RAW_MAX = 955
const Y_RAW_MIN = 61
const Y_RAW_MAX = 955
const TOUCH_SCAN_PAUSE_MS = 2
const IDLE_REPORT_MS = 20
const STROKE_BREAK_MS = 120
// Keep one character open long enough to move the finger between strokes.
// STROKE_BREAK_MS still prevents separate strokes from being connected.
const CHARACTER_END_MS = 1300
const PANEL_WIDTH = 16
const PANEL_HEIGHT = 18

function release(pin: DigitalPin): void {
    pins.digitalReadPin(pin)
    pins.setPull(pin, PinPullMode.PullNone)
}

function releaseAll(): void {
    release(X1_DIGITAL); release(X2); release(Y1_DIGITAL); release(Y2)
    control.waitMicros(20)
}

function detectTouch(): boolean {
    releaseAll()
    pins.digitalWritePin(X1_DIGITAL, 1)
    pins.digitalWritePin(X2, 1)
    pins.setPull(Y1_DIGITAL, PinPullMode.PullDown)
    control.waitMicros(30)
    const detected = pins.digitalReadPin(Y1_DIGITAL) > 0
    releaseAll()
    return detected
}

function readRawX(): number {
    releaseAll()
    pins.digitalWritePin(X1_DIGITAL, 0)
    pins.digitalWritePin(X2, 1)
    release(Y1_DIGITAL); control.waitMicros(30)
    pins.analogReadPin(Y1_ANALOG); control.waitMicros(10)
    return pins.analogReadPin(Y1_ANALOG)
}

function readRawY(): number {
    releaseAll()
    pins.digitalWritePin(Y1_DIGITAL, 0)
    pins.digitalWritePin(Y2, 1)
    release(X1_DIGITAL); control.waitMicros(30)
    pins.analogReadPin(X1_ANALOG); control.waitMicros(10)
    return pins.analogReadPin(X1_ANALOG)
}

function mapCell(raw: number, minimum: number, maximum: number, cells: number): number {
    const mapped = Math.idiv((raw - minimum) * (cells - 1) + Math.idiv(maximum - minimum, 2), maximum - minimum)
    return Math.constrain(mapped, 0, cells - 1)
}

function sendSample(touch: boolean, x: number, y: number, rawX: number, rawY: number): void {
    serial.writeLine("" + input.runningTime() + "," + x + "," + y + "," + (touch ? 1 : 0) + "," + rawX + "," + rawY)
}

let drawing = pins.createBuffer(PANEL_WIDTH * PANEL_HEIGHT)
let writing = false
let lastTouchTime = 0
let lastX = -1
let lastY = -1
let touchedSamples = 0

function setPixel(x: number, y: number, value: number): void {
    if (x < 0 || x >= PANEL_WIDTH || y < 0 || y >= PANEL_HEIGHT) return
    const index = y * PANEL_WIDTH + x
    if (drawing[index] < value) drawing[index] = value
}

function plotPoint(x: number, y: number): void {
    setPixel(x, y, 255)
    setPixel(x - 1, y, 150); setPixel(x + 1, y, 150)
    setPixel(x, y - 1, 150); setPixel(x, y + 1, 150)
}

function drawLine(x0: number, y0: number, x1: number, y1: number): void {
    const dx = Math.abs(x1 - x0)
    const sx = x0 < x1 ? 1 : -1
    const dy = -Math.abs(y1 - y0)
    const sy = y0 < y1 ? 1 : -1
    let error = dx + dy
    while (true) {
        plotPoint(x0, y0)
        if (x0 == x1 && y0 == y1) break
        const twiceError = 2 * error
        if (twiceError >= dy) { error += dy; x0 += sx }
        if (twiceError <= dx) { error += dx; y0 += sy }
    }
}

function normalizeDrawing(): Buffer {
    let minX = PANEL_WIDTH; let minY = PANEL_HEIGHT; let maxX = -1; let maxY = -1
    for (let y = 0; y < PANEL_HEIGHT; y++) {
        for (let x = 0; x < PANEL_WIDTH; x++) {
            if (drawing[y * PANEL_WIDTH + x] > 0) {
                minX = Math.min(minX, x); minY = Math.min(minY, y)
                maxX = Math.max(maxX, x); maxY = Math.max(maxY, y)
            }
        }
    }
    const normalized = pins.createBuffer(PANEL_WIDTH * PANEL_HEIGHT)
    if (maxX < minX || maxY < minY) return normalized
    const sourceWidth = maxX - minX + 1
    const sourceHeight = maxY - minY + 1
    let targetWidth = 12
    let targetHeight = Math.max(1, Math.idiv(sourceHeight * targetWidth + Math.idiv(sourceWidth, 2), sourceWidth))
    if (targetHeight > 14) {
        targetHeight = 14
        targetWidth = Math.max(1, Math.idiv(sourceWidth * targetHeight + Math.idiv(sourceHeight, 2), sourceHeight))
    }
    const offsetX = Math.idiv(PANEL_WIDTH - targetWidth, 2)
    const offsetY = Math.idiv(PANEL_HEIGHT - targetHeight, 2)
    for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
            const value = drawing[y * PANEL_WIDTH + x]
            if (value > 0) {
                const targetX = offsetX + Math.min(targetWidth - 1, Math.idiv((x - minX) * targetWidth, sourceWidth))
                const targetY = offsetY + Math.min(targetHeight - 1, Math.idiv((y - minY) * targetHeight, sourceHeight))
                const targetIndex = targetY * PANEL_WIDTH + targetX
                if (normalized[targetIndex] < value) normalized[targetIndex] = value
            }
        }
    }
    return normalized
}

function hexByte(value: number): string {
    const digits = "0123456789ABCDEF"
    return digits.charAt(Math.idiv(value, 16)) + digits.charAt(value % 16)
}

function sendModelBitmap(now: number, bitmap: Buffer): void {
    serial.writeLine("#bitmap," + now)
    for (let y = 0; y < PANEL_HEIGHT; y++) {
        let row = ""
        for (let x = 0; x < PANEL_WIDTH; x++) row += hexByte(bitmap[y * PANEL_WIDTH + x])
        serial.writeLine("#bitmap-row," + now + "," + y + "," + row)
    }
}

function beginCharacter(now: number): void {
    drawing = pins.createBuffer(PANEL_WIDTH * PANEL_HEIGHT)
    writing = true; touchedSamples = 0; lastX = -1; lastY = -1
    basic.clearScreen()
    serial.writeLine("#start," + now)
}

function finishCharacter(now: number): void {
    writing = false; lastX = -1; lastY = -1
    if (touchedSamples < 4) {
        serial.writeLine("#discard," + now)
        return
    }
    const modelBitmap = normalizeDrawing()
    sendModelBitmap(now, modelBitmap)
    const probabilities = Mnist16x18.probabilities(modelBitmap)
    let result = 0
    let probabilityLine = "#prob," + now
    for (let digit = 0; digit < 10; digit++) {
        probabilityLine += "," + probabilities[digit]
        if (probabilities[digit] > probabilities[result]) result = digit
    }
    serial.writeLine(probabilityLine)
    // Keep #result so older monitor versions can still receive this firmware.
    serial.writeLine("#result," + now + "," + result)
    basic.showNumber(result)
}

serial.redirectToUSB()
serial.setBaudRate(BaudRate.BaudRate115200)
releaseAll()
let lastIdleReport = 0

basic.forever(function () {
    const now = input.runningTime()
    if (detectTouch()) {
        const rawX = readRawX()
        const rawY = readRawY()
        const x = mapCell(rawX, X_RAW_MIN, X_RAW_MAX, PANEL_WIDTH)
        const y = mapCell(rawY, Y_RAW_MIN, Y_RAW_MAX, PANEL_HEIGHT)
        if (!writing) beginCharacter(now)
        sendSample(true, x, y, rawX, rawY)
        if (lastX >= 0 && now - lastTouchTime <= STROKE_BREAK_MS) drawLine(lastX, lastY, x, y)
        else plotPoint(x, y)
        lastX = x; lastY = y; lastTouchTime = now; touchedSamples += 1
        basic.pause(TOUCH_SCAN_PAUSE_MS)
    } else {
        if (writing && now - lastTouchTime > STROKE_BREAK_MS) { lastX = -1; lastY = -1 }
        if (writing && now - lastTouchTime >= CHARACTER_END_MS) finishCharacter(now)
        if (now - lastIdleReport >= IDLE_REPORT_MS) {
            sendSample(false, 0, 0, 0, 0)
            lastIdleReport = now
        }
        basic.pause(1)
    }
})
