import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';

// maplibre finds its worker by a file name the bundler cannot see, so that file was never
// shipped and maps drew no streets. Hand it the bundled copy instead.
maplibregl.setWorkerUrl(workerUrl);

export { maplibregl };
