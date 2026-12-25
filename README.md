# babylon_ros

## Overview

Babylon_ros is a Node.JS API for rendering [ROS 2](https://ros.org) based URDFs and Xacro in a web browser or Visual Studio Code compatible extension using [the Babylon.js graphics engine](https://www.babylonjs.com/). It now includes **browser-based OpenSCAD support** for real-time SCAD to STL conversion with customizable parameters.

<div align="center">
  
[![Mule Robot Demo](https://img.shields.io/badge/🤖_Interactive_Demo-View_3D_Robot-blue?style=for-the-badge&logo=github)](https://ranch-hand-robotics.github.io/babylon_ros/urdf-viewer.html?urdf=https://raw.githubusercontent.com/Ranch-Hand-Robotics/babylon_ros/main/test/testdata/mule.urdf)
[![OpenSCAD Viewer](https://img.shields.io/badge/🔧_OpenSCAD_Viewer-Launch-green?style=for-the-badge&logo=github)](https://ranch-hand-robotics.github.io/babylon_ros/web/viewer-openscad.html)

</div>

### Universal URDF Viewer

The generic URDF viewer accepts any URDF or Xacro file via URL parameters:

```
https://ranch-hand-robotics.github.io/babylon_ros/docs/urdf-viewer.html?urdf=YOUR_URDF_URL
```

**Example URLs:**
- **Mule Robot**: `https://ranch-hand-robotics.github.io/babylon_ros/urdf-viewer.html?urdf=https://raw.githubusercontent.com/Ranch-Hand-Robotics/babylon_ros/main/test/testdata/mule.urdf`
- **R2 Robot**: `https://ranch-hand-robotics.github.io/babylon_ros/urdf-viewer.html?urdf=https://raw.githubusercontent.com/Ranch-Hand-Robotics/babylon_ros/main/test/testdata/r2.urdf`

This makes it easy to embed live robot visualizations in any README by simply linking to the viewer with your URDF file URL.

### OpenSCAD Viewer (NEW!)

Convert OpenSCAD files to STL directly in your browser with real-time customization:

- **Upload & Convert**: Load .scad files and convert to STL instantly
- **Customizer UI**: Automatic parameter controls from OpenSCAD comments
- **Real-time Preview**: Adjust parameters and see results immediately
- **Download Export**: Save converted STL files locally
- **Library Support**: Include OpenSCAD libraries for complex models

**Try it out**: [Online OpenSCAD Viewer](https://ranch-hand-robotics.github.io/babylon_ros/web/viewer-openscad.html)

## Features

- 🤖 **URDF and Xacro Object Model**: Loads and validates URDF and Xacro files into an object model you can access
- 🔧 **OpenSCAD Conversion**: Convert .scad files to STL in the browser using WebAssembly
- 🎛 **OpenSCAD Customizer**: Automatic UI generation from customizer variables in .scad files
- 🌐 **Web Rendering Interface**: Access your visualizations from any device with a web browser
- 📸 **Screenshot API**: Capture clean screenshots of your scenes without UI elements as base64 PNG images
- 📊 **Progress Tracking**: Monitor mesh/asset loading progress with callback API for custom progress bars

## Non-Features
- **No Real-time Visualization**: This package does not provide real-time visualization capabilities. It is focused on static visualization and interaction.
- **No Simulation**: Babylon ROS does not include a physics engine for simulating dynamics or collisions.
- **No Sensor visualization**: The package does not simulate or visualize sensors.

## Installation
Babylon_ros is available via the [Node Package Manager](https://npmjs.com) package that can be installed in your web application. To install, run:

```bash
npm install --save @ranchhandrobotics/babylon_ros
```

## Usage
To use Babylon ROS in your web application, you need to set up a basic HTML page and include the Babylon.js library along with the Babylon ROS package. 

Here’s a simple example which renders a the Test Page included in this package:

```html
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <style nonce="${nonce}">
        html,
        body {
            overflow: hidden;
            width: 100%;
            height: 100%;
            margin: 0;
            padding: 0;
        }

        #renderCanvas {
            width: 100%;
            height: 100%;
            touch-action: none;
        }
    </style>
    <title>URDF Preview</title>
</head>
<body>
    <canvas id="renderCanvas" touch-action="none"></canvas>    
    <script src="./ros.js"></script>
    <script>
        
        window.addEventListener("load", babylon_ros.RenderTestMain);

    </script>

</body>
</html>
```

## OpenUSD robot kinematics (experimental)

`UsdRobot` adapts meshes and transforms imported by the matching Babylon 9.40.0
USD metadata fork. It does not parse USDA text or import a second copy of the
visuals. Request `includeMetadata: true` and pass the loader's completion result
to the existing visualizer:

```typescript
const robot = robotScene.applyUSD({ container, root, nodesById, metadata });
robot.setJointPosition('/Robot/Joints/elbow', Math.PI / 4); // radians
robot.setJointPosition('/Robot/Joints/slide', 0.05); // meters
robot.resetPose();
console.log(robot.diagnostics);
```

For TypeScript consumers, guard `metadata` and
`container instanceof BABYLON.AssetContainer` before constructing the argument:
the loader's completion callback also serves direct imports with abstract
containers. Apply the result after awaiting `LoadAssetContainerAsync` so the
scene loader has finished collecting its assets.

The importer, worker, glue, WASM and schema-data files must come from the same
metadata-enabled build; the published Babylon runtime does not provide this
sidecar. Stage metadata must explicitly declare Z-up and MKS units as specified
by [REP-0158](https://reps.openrobotics.org/rep-0158-2006/).

Fixed, revolute, continuous and prismatic joints use both USD attachment frames.
Topology follows body relationships rather than prim nesting, including reversed
endpoints and world attachments. Initial poses are recovered from the composed
body transforms, not drive targets. Full prim paths are the stable lookup keys;
`ros:joint:name` is the ROS-facing name (ambiguous names require a full path).
Imported bodies must have rigid transforms; leaf geometry may retain scale.

Closed loops, excluded articulation edges, unsupported joints and multiple
articulation roots make their connected component read-only. Constraints and
diagnostics remain inspectable. Explicit ROS frames and resolved namespaces are
available through `frames`, `frameIds` and `contexts`; authored optical-frame
transforms are preserved without adding another camera-axis conversion.
ROS interfaces and vendor properties are inspect-only: no networking,
controllers, mimic behavior or physics simulation is executed.

`UsdRobot` owns its `AssetContainer`; dispose the robot, not both separately.
Reload/recompose variants into a new container so geometry and metadata stay
synchronized. `RobotScene.applyUSD` consumes the existing scene's container,
retains the importer's single coordinate conversion, and uses the existing
camera, selection and joint exercise controls.

## OpenSCAD Support

Babylon_ros now includes comprehensive OpenSCAD support for browser-based conversion and customization. The implementation uses WebAssembly to provide fast, client-side SCAD to STL conversion.

### Quick Start with OpenSCAD

```typescript
import * as babylon_ros from '@ranchhandrobotics/babylon_ros';

// Parse customizer variables from SCAD code
const scadCode = `
// width = 10
// height = 20  
// radius = 5

cube([width, height, 1]);
cylinder(r=radius, h=height);
`;

const customizer = babylon_ros.parseOpenSCADCustomizer(scadCode);
console.log(customizer.variables); // Parameter list

// Convert to STL with custom parameters
const result = await babylon_ros.convertOpenSCAD({
  scadContent: scadCode,
  filename: 'model.scad',
  parameterOverrides: { width: 20, height: 30, radius: 8 }
});

if (result.success) {
  // Use result.outputData (Uint8Array of STL binary)
  saveSTLFile(result.outputData, 'model.stl');
}
```

### Creating a Customizer UI

```typescript
// Create UI component
const ui = babylon_ros.createOpenSCADCustomizerUI();

// Render to container with change handler
ui.render(document.getElementById('customizer-ui'), customizer, (values) => {
  console.log('Parameters changed:', values);
  // Re-render model with new values
});

// Programmatic access
const currentValues = ui.getValues();
ui.setValues({ width: 25 });
```

### Full OpenSCAD API Reference

For complete documentation on OpenSCAD integration, including:
- Web Worker implementation details
- Parameter parsing and validation
- Library file loading
- Customizer widget types
- Browser compatibility

See [OPENSCAD_README.md](./OPENSCAD_README.md) for comprehensive documentation.

### Online OpenSCAD Viewer

A full-featured web application is available at:
- **[OpenSCAD Viewer](./web/viewer-openscad.html)** - Upload .scad files and customize in real-time

Features:
- File upload and preview
- Automatic customizer UI generation
- Real-time parameter adjustment  
- STL download export
- Responsive design for mobile/desktop

## Local Development

Use Node.js 24 LTS (minimum 22.12). Babylon core, GUI, loaders, and materials
are aligned on 9.40.0. WebXR is still supported by Babylon 9; this project has
no separate XR subsystem to remove.

The COLLADA loader is installed from npm as
`@ranchhandrobotics/babylon-collada-loader@^0.1.1`; no sibling checkout is
required. Release builds reject local runtime dependency references.

### Build and test

```bash
npm ci
npm run typecheck
npm test -- --runInBand
npm audit
npm run build
```

Unit tests run offline against TypeScript sources, with fresh Babylon
`NullEngine` scenes and real STL, GLB, and COLLADA loader tests. Only tests
needing browser APIs use jsdom. Unit tests do not build native OpenSCAD.

`npm run build` cleans generated output, bundles the library, browser demo, and
workers, and emits public TypeScript declarations. Cleaning prevents obsolete
Babylon chunks from being shipped after dependency removal; hand-authored web
pages and OpenSCAD runtime inputs are preserved. To enable OpenSCAD conversion, provision its runtime
separately with `npm run download-openscad` or
`npm run build-openscad-from-source`. Then run `npm run test:integration` to
build and test the actual Node worker, including nested include resolution.
Integration tests fail rather than silently pass when the runtime is missing.

TypeScript 6 and ts-loader 9 are the latest releases compatible with the
current ts-jest toolchain; ts-loader 10 requires TypeScript 7, which ts-jest
does not yet support. Node types follow the Node 24 LTS test environment.
Unused viewer, serializers, prebuilt OpenSCAD, and type dependencies have been
removed. Jest's transitive `glob` and `minimatch` are overridden to maintained,
patched releases rather than their deprecated versions. The `xml-loader`
override prevents the COLLADA loader from installing vulnerable xml2js 0.4.
Revisit these overrides when their upstream dependency ranges are updated.

## Staged Publishing to npmjs

The **Stage package for npmjs** workflow (`.github/workflows/publish.yaml`)
builds and tests a production package, including the native OpenSCAD worker,
then uploads its tarball as the `npm-package` artifact. A separate job stages
that exact tarball with OIDC; it does not rebuild or run package lifecycle
scripts with publishing credentials.

Configure the package's [npm trusted publisher](https://docs.npmjs.com/trusted-publishers):

- Organization: `Ranch-Hand-Robotics`
- Repository: `babylon_ros`
- Workflow filename: `publish.yaml`
- Environment: `npm-publish` (create the matching GitHub environment)
- Allow `npm stage publish`; disable direct `npm publish` permission.

No `NPM_TOKEN` secret is required. The workflow uses Node.js 24 and npm 12.2.1;
[staged publishing](https://docs.npmjs.com/staged-publishing) requires at least
npm 11.15.0 and Node.js 22.14.0.

Increment `package.json` and the lockfile to an unused version before running
the workflow manually from `main`, or publishing a GitHub release tagged
`v<package.json version>`. The release tag is checked before building.
Manual runs select `latest` or `next`; GitHub prereleases automatically use
`next`, and other releases use `latest`. The selected tag takes effect only
after approval and cannot be changed while the version is staged.

A maintainer must review and approve the staged version on npmjs.com's
**Staged Packages** page or with a signed-in npm CLI account:

```sh
npm stage list @ranchhandrobotics/babylon_ros
npm stage view <stage-id>
npm stage download <stage-id>
npm stage approve <stage-id>
```

Approval requires 2FA and makes the package public. The workflow never approves
a stage automatically. To discard an incorrect stage, use
`npm stage reject <stage-id>`; staged and published versions share the same
version namespace. Approve a new COLLADA loader release before updating this
project's dependency and lockfile to require it.

## License Notes for OpenSCAD Distribution

`babylon_ros` is MIT-licensed, but OpenSCAD functionality uses runtime artifacts from `openscad-wasm` (GPL-2.0-or-later).

If you redistribute builds that include OpenSCAD runtime artifacts, review:

- [LICENSE-COMPATIBILITY.md](LICENSE-COMPATIBILITY.md)
- [THIRDPARTYNOTICES.md](THIRDPARTYNOTICES.md)

## Support
If you encounter any issues with this package, the following resources are provided:

### Github Issues
Bugs and feature requests are handled through [Github Issues in the Repository](https://github.com/Ranch-Hand-Robotics/babylon_ros/issues). 

If you find that you are hitting the same issue as someone else, please give a :+1: or comment on an existing issue.

Please provide as much details as possible, including an isolated reproduction of the issue or a pointer to an online repository.

### Discussions
[Github Discussions](https://github.com/orgs/Ranch-Hand-Robotics/discussions) are provided for community driven general guidance, walkthroughs, or support.

## Sponsor
If you find this package useful, please consider [sponsoring Ranch Hand Robotics](https://github.com/sponsors/Ranch-Hand-Robotics) to help support the development of this package and other open source projects.

