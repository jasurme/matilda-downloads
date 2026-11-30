# Matilda downloads

This separate public repository hosts only Matilda's download website through GitHub Pages.

Installers are stored on Google Drive. The app source repository stays private. No credentials, personal notes, database files or user data belong here.

The CNAME record for `matilda.tightspace.xyz` must point to `jasurme.github.io`. GitHub Pages and the existing Namecheap DNS record must both be configured before the custom domain serves this website.

## Image gallery

Five clean/predicted pairs are joined using Python and Pillow: 1 (also 10) with 7, 2 with 9, 3 with 8, 11 with 4, and 12 with 5. The script crops away screenshot chrome, preserves existing prediction overlays, proportionally resizes to equal-width panels without upscaling, and saves lossless PNGs. No generated imagery is used. Image 6 stays separate; all 12 originals remain available.

Rebuild with `python -m pip install Pillow` and `python scripts/merge-comparisons.py`. The manifest records source filenames, crop coordinates, output sizes and checksums. The script verifies the pasted panels against the original cropped/resized pixels.
