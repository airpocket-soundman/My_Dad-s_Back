// Standalone hardware check. A heart means the embedded model self-test passed.
// Replace this file's input with the 16x18 touch sensor frame when integrating hardware.
if (Mnist16x18.selfTest()) {
    basic.showIcon(IconNames.Heart)
} else {
    basic.showIcon(IconNames.No)
}

