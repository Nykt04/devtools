'use client';

import {
  ArrowLeftRight,
  Clapperboard,
  Contrast,
  Eraser,
  Eye,
  FileArchive,
  FileCheck2,
  FileCode2,
  FileDown,
  FileImage,
  Files,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  ImageDown,
  Palette,
  Pipette,
  Presentation,
  SwatchBook,
  Table2,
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
    case 'FileText':
      return <FileText className={className} />;
    case 'FileSpreadsheet':
      return <FileSpreadsheet className={className} />;
    case 'Presentation':
      return <Presentation className={className} />;
    case 'FileImage':
      return <FileImage className={className} />;
    case 'FileCheck2':
      return <FileCheck2 className={className} />;
    case 'FileCode2':
      return <FileCode2 className={className} />;
    case 'Table2':
      return <Table2 className={className} />;
    case 'Clapperboard':
      return <Clapperboard className={className} />;
    default:
      return <Wrench className={className} />;
  }
}
