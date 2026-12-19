// JavaScript for Automation; executed only for an explicit paste on macOS.
ObjC.import('AppKit');
function run() {
    var board = $.NSPasteboard.generalPasteboard;
    var data = board.dataForType('public.png');
    if (data.isNil()) {
        var image = board.dataForType('public.tiff');
        if (image.isNil()) image = board.dataForType('public.jpeg');
        if (image.isNil()) return '';
        if (Number(image.length) > 32 * 1024 * 1024) return 'TOO_LARGE';
        var bitmap = $.NSBitmapImageRep.imageRepWithData(image);
        if (bitmap.isNil()) return '';
        if (Number(bitmap.pixelsWide) * Number(bitmap.pixelsHigh) > 24000000) return 'TOO_LARGE';
        data = bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $.NSDictionary.dictionary);
    }
    if (data.isNil()) return '';
    if (Number(data.length) > 8 * 1024 * 1024) return 'TOO_LARGE';
    return ObjC.unwrap(data.base64EncodedStringWithOptions(0));
}
