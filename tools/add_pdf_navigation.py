"""Place PDF-only navigation in the band reserved above the running footer."""

import json
import sys
from pathlib import Path

from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, DecodedStreamObject, DictionaryObject, NameObject


def add_navigation(source, output, sections):
    reader = PdfReader(source)
    writer = PdfWriter(clone_from=reader)
    first = sections[0]['page']
    # Both the page number and title in each contents row link to its heading.
    links = [a.get_object()['/Dest'] for p in reader.pages[1:first - 1]
             for a in p.get('/Annots', []) if '/Dest' in a.get_object()]
    if len(links) != 2 * len(sections) or links[::2] != links[1::2]:
        raise ValueError('Expected two matching contents links per section')
    destinations = links[::2]
    font = DictionaryObject({NameObject('/Type'): NameObject('/Font'),
                             NameObject('/Subtype'): NameObject('/Type1'),
                             NameObject('/BaseFont'): NameObject('/Helvetica-Bold')})
    # Isolate Qt's inverted coordinate system from the footer's PDF points.
    save = DecodedStreamObject()
    save.set_data(b'q\n')
    save_ref = writer._add_object(save)
    for i, section in enumerate(sections):
        end = sections[i + 1]['page'] - 1 if i + 1 < len(sections) else len(writer.pages)
        for index in range(section['page'] - 1, end):
            page = writer.pages[index]
            width = float(page.mediabox.width)
            # In PDF points the content ends at 68 and the footer rule sits at 40.
            # Use the same coordinates for the text, chevrons and link rectangles.
            commands = ['Q q 0.13 0.29 0.42 rg 0.13 0.29 0.42 RG 1 w']
            for label, target, x, arrow in [
                ('Previous', i - 1, 45, '6 0 m 2 4 l 6 8 l'),
                ('Up', section['parent'], width / 2 - 12, '0 2 m 4 6 l 8 2 l'),
                ('Next', i + 1, width - 76, '25 0 m 29 4 l 25 8 l'),
            ]:
                if not 0 <= target < len(sections):
                    continue
                text_x = 0 if label == 'Next' else 12
                right = {'Previous': 52, 'Up': 26, 'Next': 31}[label]
                commands.append(f'q 1 0 0 1 {x} 48 cm {arrow} S '
                                f'BT /NavFont 9 Tf {text_x} 1 Td ({label}) Tj ET Q')
                writer.add_annotation(index, {
                    '/Type': '/Annot', '/Subtype': '/Link', '/Border': [0, 0, 0],
                    '/Rect': [x - 4, 43, x + right + 4, 58], '/Dest': destinations[target],
                })
            commands.append('Q')
            page['/Resources']['/Font'][NameObject('/NavFont')] = font
            overlay = DecodedStreamObject()
            overlay.set_data(('\n' + '\n'.join(commands) + '\n').encode('ascii'))
            contents = page.raw_get('/Contents')
            streams = contents.get_object()
            if not isinstance(streams, ArrayObject):
                streams = ArrayObject([contents])
            page[NameObject('/Contents')] = ArrayObject([save_ref, *streams, writer._add_object(overlay)])
    writer.write(output)


if __name__ == '__main__':
    add_navigation(Path(sys.argv[1]), Path(sys.argv[2]), json.load(sys.stdin))
