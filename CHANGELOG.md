# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed
- Removed the background sphere that could clip and flicker when framing small models. Backgrounds now use the scene color configured by `setBackgroundColor()`.

### Changed
- Removed the Enhanced Mode menu toggle; grid and mirror configuration APIs remain available, as does `toggleEnhancedVisuals()` for existing callers.

## [0.4.0]

### Changed
- Updated default camera angle to position X and Y axes pointing away from the user for improved default viewing perspective
- Reduced axis label size by 50% for better visual clarity
- Adjusted camera position to opposite side on reset for improved default viewing angle (2026-01-03)
- Improved axis label positioning with billboard mode for camera-facing labels (2026-01-03)
- Updated world axis size and refined camera angles for better visualization (2026-01-03)
- Reverted grid label position changes (2026-01-03)

## [2026-01-02]

### Enhanced
- Improved text visibility and axis labeling in RobotScene
- Adjusted mirror position for better reflections
- Refined camera panning behavior for smoother controls

## [2025-11-27]

### Added
- OBJ file format support with test cases
- Enhanced lighting and material handling in scenes

### Changed
- Updated package versions and dependencies
- Synchronized package lock file
- Updated GitHub sponsor information in FUNDING.yml

## [2025-09-16]

### Fixed
- Updated link for Mule Robot Demo in README

## [2025-09-14 - 2025-09-15]

### Added
- UI refresh functionality with settings
- Bootstrap API documentation
- Grid units display feature
- Hamburger menu for controls

### Changed
- Moved controls to hamburger menu for cleaner UI
- Moved load UI components
- Reduced code bloat and improved organization

### Fixed
- Various documentation fixes
- Code review corrections

## [2025-09-08]

### Added
- Comprehensive documentation system
- Iteration on UI and documentation layout

### Fixed
- URDF parsing issues
- CI/CD pipeline fixes
- Mule robot test case

## [2025-09-07]

### Changed
- Migrated project from Polyhobbyist to Ranch Hand Robotics organization
- Updated publish workflow configurations

## [2025-08-28]

### Changed
- Removed screenshot button from RobotScene UI
- Disabled camera reset on clear for better UX

### Fixed
- Package version updates

## [2025-08-19]

### Added
- Load complete callback to Mesh for automatic framing
- Automatic robot framing on load

### Changed
- Bumped version to 0.1.6
- Removed unneeded packages

## [2025-08-18]

### Added
- Canvas dependency for improved rendering
- Enhanced screenshot functionality

## [2025-08-16]

### Added
- Screenshot API for capturing scene images

## [2025-06-08]

### Fixed
- Header corrections

## [2025-05-29]

### Changed
- Updated file paths in launch.json
- Adjusted scaling in GeometryMesh
- Bumped version to 0.1.4

---

For more detailed information about changes, please refer to the [commit history](https://github.com/ranchhandrobotics/babylon_ros/commits/).
