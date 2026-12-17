import React, { useRef } from 'react';
import { FileUpload } from 'components/base/file-upload/file-upload';
import Button from 'components/ui/Button';

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif'];
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;

// Plain-language error for a chosen file, or null when it is fine.
export const validateImageFile = (file) => {
  if (!file) return null;
  if (!IMAGE_TYPES.includes(file.type)) return 'Use a JPEG, PNG, WebP or GIF image.';
  if (file.size > IMAGE_MAX_BYTES) return 'The image must be smaller than 5 MB.';
  return null;
};

// Hairline dropzone: drag a file onto it or click to choose. Shows the picked image with Replace / Remove.
// `previewUrl` is the current image (an existing URL or an object URL); `onPick(file)` gets only valid files.
const ImageDropzone = ({ id, previewUrl, onPick, onRemove, error, onError, disabled }) => {
  const inputRef = useRef(null);

  const handleFile = (file) => {
    if (!file) return;
    const problem = validateImageFile(file);
    if (problem) { onError?.(problem); return; }
    onError?.(null);
    onPick(file);
  };

  const input = (
    <input
      ref={inputRef}
      type="file"
      accept={IMAGE_TYPES.join(',')}
      className="hidden"
      data-testid="product-image-input"
      onChange={(e) => { handleFile(e.target.files?.[0]); e.target.value = ''; }}
    />
  );

  if (previewUrl) {
    return (
      <div id={id} className={`flex items-center gap-3 border rounded-spa p-2.5 ${error ? 'border-error' : 'border-border'}`}>
        <div className="w-16 h-16 rounded-spa overflow-hidden border border-border bg-background shrink-0">
          <img src={previewUrl} alt="Product preview" className="w-full h-full object-cover" />
        </div>
        <div className="flex items-center gap-3 text-body-2-regular font-body-medium">
          <Button variant="ghost" size="xs" disabled={disabled} onClick={() => inputRef.current?.click()}>Replace</Button>
          <Button variant="ghost" size="xs" disabled={disabled} onClick={onRemove}>Remove</Button>
        </div>
        {input}
      </div>
    );
  }

  // BoardUI's FileUpload draws the drop box; the picked file still goes through handleFile (type and size checks).
  return (
    <div id={id} aria-invalid={error ? true : undefined} className={disabled ? 'pointer-events-none opacity-60' : undefined}>
      <FileUpload allowedExtensions={IMAGE_EXTENSIONS} maxBytes={IMAGE_MAX_BYTES} onUploadComplete={handleFile} />
    </div>
  );
};

export default ImageDropzone;
