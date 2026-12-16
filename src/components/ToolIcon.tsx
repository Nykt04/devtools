'use client';

import {
  ArrowLeftRight,
  Eraser,
  FileArchive,
  FileDown,
  Files,
  ImageDown,
  Unlock,
  Video,
  Wrench,
} from 'lucide-react';

interface ToolIconProps {
  name: string;
  className?: string;
}

export function ToolIcon({ name, className = 'w-5 h-5' }: ToolIconProps) {
  switch (name) {
    case 'ArrowLeftRight':
      return <ArrowLeftRight className={className} />;
    case 'ImageDown':
      return <ImageDown className={className} />;
    case 'Eraser':
      return <Eraser className={className} />;
    case 'Video':
      return <Video className={className} />;
    case 'FileDown':
      return <FileDown className={className} />;
    case 'Files':
      return <Files className={className} />;
    case 'Unlock':
      return <Unlock className={className} />;
    case 'FileArchive':
      return <FileArchive className={className} />;
    default:
      return <Wrench className={className} />;
  }
}
