'use client';

import {
  ArrowLeftRight,
  Contrast,
  Eraser,
  Eye,
  FileArchive,
  FileDown,
  Files,
  Image as ImageIcon,
  ImageDown,
  Palette,
  Pipette,
  SwatchBook,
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
    case 'Contrast':
      return <Contrast className={className} />;
    case 'Palette':
      return <Palette className={className} />;
    case 'Pipette':
      return <Pipette className={className} />;
    case 'SwatchBook':
      return <SwatchBook className={className} />;
    case 'Eye':
      return <Eye className={className} />;
    case 'Image':
      return <ImageIcon className={className} />;
    default:
      return <Wrench className={className} />;
  }
}
