"""Starts the pinned kernel with any grail layers beside this file applied in memory. A layer that fails is skipped;
with none on, this is exactly `python brainstem.py`. Run from the kernel's rapp_brainstem folder."""
import importlib.util, os, runpy, sys, glob
here = os.path.dirname(os.path.abspath(__file__))
for p in sorted(glob.glob(os.path.join(here, "layers", "*.py"))):
    try:
        s = importlib.util.spec_from_file_location("grail_layer_" + os.path.basename(p)[:-3], p)
        m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
        if m.apply(): print("[openrappter] layer on: %s" % os.path.basename(p), flush=True)
    except Exception as e:
        print("[openrappter] layer skipped: %s (%s)" % (os.path.basename(p), str(e)[:120]), flush=True)
sys.argv = ["brainstem.py"] + sys.argv[1:]
sys.path.insert(0, os.getcwd())
runpy.run_path(os.path.join(os.getcwd(), "brainstem.py"), run_name="__main__")
