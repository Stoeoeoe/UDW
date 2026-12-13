using System;
using System.Linq;
using Core.Tile;
using Core.Tile.Vulcanus;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering.Universal;
using UnityEngine.SceneManagement;

namespace Core.World.Editor
{
    /// <summary>
    /// Shows the open scene's imported island outside play mode. Its terrain is cloned into a preview scene and rendered through the world's
    /// sheared low-res camera. Drag to look around, scroll to zoom. It rebuilds when the island's map or the world's art
    /// reimports, so a map saved in Vulcanus shows here once Unity has imported it, and when an asset of the world's,
    /// such as a terrain definition, is edited.
    /// </summary>
    public sealed class IslandPreviewWindow : EditorWindow
    {
        /// <summary>Half the depth range rendered around the focus, in world units, as on the game's camera.</summary>
        private const float DepthRange = 256;

        private const string ArtFolder = "Assets/Core/World/";

        private Scene _scene;
        private UnityEngine.Camera _camera;
        private RenderTexture _target;
        private WorldLook _look;
        private Vector2 _focus;
        private int _zoom = 3;
        private string _islandPath;
        private string _palettePath;
        private string _stylePath;
        private string _error;

        [MenuItem("Tools/World/Island Preview")]
        private static void Open() => GetWindow<IslandPreviewWindow>("Island Preview");

        private void OnEnable()
        {
            EditorApplication.playModeStateChanged += OnPlayModeChanged;
            ObjectChangeEvents.changesPublished += OnObjectsChanged;
            Rebuild();
        }

        private void OnDisable()
        {
            EditorApplication.playModeStateChanged -= OnPlayModeChanged;
            ObjectChangeEvents.changesPublished -= OnObjectsChanged;
            EditorApplication.delayCall -= Rebuild;
            Teardown();
        }

        // Editing an asset, such as a terrain definition in the inspector, does not reimport it.
        private void OnObjectsChanged(ref ObjectChangeEventStream stream)
        {
            for (var i = 0; i < stream.length; i++)
            {
                if (stream.GetEventType(i) != ObjectChangeKind.ChangeAssetObjectProperties) continue;
                stream.GetChangeAssetObjectPropertiesEvent(i, out var change);
                if (Watches(AssetDatabase.GUIDToAssetPath(change.guid)))
                {
                    ScheduleRebuild();
                    return;
                }
            }
        }

        private bool Watches(string path) => path == _islandPath || path == _palettePath || path == _stylePath
            || path.StartsWith(ArtFolder, StringComparison.Ordinal);

        // The game owns the world's shader globals in play mode; the preview steps aside and comes back after.
        private void OnPlayModeChanged(PlayModeStateChange change)
        {
            if (change == PlayModeStateChange.ExitingEditMode)
            {
                EditorApplication.delayCall -= Rebuild;
                Teardown();
            }
            else if (change == PlayModeStateChange.EnteredEditMode) Rebuild();
        }

        private void ScheduleRebuild()
        {
            EditorApplication.delayCall -= Rebuild;
            EditorApplication.delayCall += Rebuild;
        }

        private void Rebuild()
        {
            Teardown();
            _error = null;
            if (EditorApplication.isPlayingOrWillChangePlaymode)
            {
                _error = "The preview pauses while the game plays.";
                return;
            }

            var roots = SceneManager.GetActiveScene().GetRootGameObjects();
            var location = roots.Select(root => root.GetComponent<TerrainMap>()).FirstOrDefault(terrain => terrain && terrain.Style.isIsland);
            if (!location)
            {
                _error = "Open a scene with an imported island.";
                return;
            }

            // Keep the paths even if building fails so the import that fixes it can rebuild the preview.
            _islandPath = AssetDatabase.GetAssetPath(PrefabUtility.GetCorrespondingObjectFromSource(location.gameObject));
            _palettePath = AssetDatabase.GetAssetPath(location.Style.terrainPalette);
            _stylePath = AssetDatabase.GetAssetPath(location.Style);
            try
            {
                _scene = EditorSceneManager.NewPreviewScene();
                var root = new GameObject("Island preview");
                SceneManager.MoveGameObjectToScene(root, _scene);
                var terrain = Instantiate(location, root.transform);
                _look = terrain.ApplyPreview();
                var map = terrain.GetComponent<VulcanusImportedMap>();
                var centre = MapManager.TileVisualOffset + new Vector2(map.Width, map.Height) * 0.5f;
                if (_focus == default) _focus = centre;

                var cameraObject = new GameObject("Preview camera", typeof(UnityEngine.Camera));
                SceneManager.MoveGameObjectToScene(cameraObject, _scene);
                _camera = cameraObject.GetComponent<UnityEngine.Camera>();
                _camera.enabled = false;
                _camera.scene = _scene;
                _camera.orthographic = true;
                _camera.allowMSAA = false;
                _camera.clearFlags = CameraClearFlags.SolidColor;
                _camera.backgroundColor = Color.black;
                // The world's shaders draw in the renderer the game's camera uses, not the project's default 2D one.
                var pixelCamera = roots.Select(sceneRoot => sceneRoot.GetComponentInChildren<LowResCamera>()).First(camera => camera);
                var renderer = new SerializedObject(pixelCamera.GetComponent<UniversalAdditionalCameraData>())
                    .FindProperty("m_RendererIndex").intValue;
                _camera.GetUniversalAdditionalCameraData().SetRenderer(renderer);
            }
            catch (Exception exception)
            {
                _error = exception.Message;
                Teardown();
            }

            Repaint();
        }

        private void Teardown()
        {
            _look?.Dispose();
            _look = null;
            if (_scene.IsValid()) EditorSceneManager.ClosePreviewScene(_scene);
            _scene = default;
            _camera = null;
            if (_target)
            {
                _target.Release();
                DestroyImmediate(_target);
            }
        }

        private void OnInspectorUpdate()
        {
            // The sea moves; redraw now and then.
            if (_camera) Repaint();
        }

        private void OnGUI()
        {
            using (new EditorGUILayout.HorizontalScope(EditorStyles.toolbar))
            {
                if (GUILayout.Button("Rebuild", EditorStyles.toolbarButton, GUILayout.Width(60))) Rebuild();
                GUILayout.Label("Zoom", GUILayout.Width(36));
                _zoom = EditorGUILayout.IntSlider(_zoom, 1, 6, GUILayout.Width(140));
                GUILayout.FlexibleSpace();
                GUILayout.Label(_islandPath ?? "", EditorStyles.miniLabel);
            }

            var area = GUILayoutUtility.GetRect(GUIContent.none, GUIStyle.none, GUILayout.ExpandWidth(true), GUILayout.ExpandHeight(true));
            if (_error != null || !_camera)
            {
                EditorGUI.HelpBox(area, _error ?? "Nothing to show.", MessageType.Info);
                return;
            }

            HandleInput(area);
            if (Event.current.type != EventType.Repaint) return;

            // One rendered texel shows as zoom screen pixels; even sizes keep texel edges on whole world texels.
            var pixels = area.size * EditorGUIUtility.pixelsPerPoint;
            int width = Even(Mathf.CeilToInt(pixels.x / _zoom)), height = Even(Mathf.CeilToInt(pixels.y / _zoom));
            if (!_target || _target.width != width || _target.height != height)
            {
                if (_target)
                {
                    _target.Release();
                    DestroyImmediate(_target);
                }
                _target = new RenderTexture(width, height, 24) { filterMode = FilterMode.Point, name = "Island preview" };
                _target.Create();
            }

            var snapped = new Vector2(LowResCamera.Snap(_focus.x), LowResCamera.Snap(_focus.y));
            LowResCamera.Aim(_camera, snapped, width, height, DepthRange);
            _camera.targetTexture = _target;
            _camera.Render();
            GUI.DrawTexture(area, _target, ScaleMode.StretchToFill, false);
        }

        private void HandleInput(Rect area)
        {
            var current = Event.current;
            if (!area.Contains(current.mousePosition)) return;
            var texelsPerPoint = EditorGUIUtility.pixelsPerPoint / _zoom / LowResCamera.PixelsPerUnit;
            if (current.type == EventType.MouseDrag && current.button == 0)
            {
                // Screen y runs down; the world's runs up.
                _focus += new Vector2(-current.delta.x, current.delta.y) * texelsPerPoint;
                current.Use();
                Repaint();
            }
            else if (current.type == EventType.ScrollWheel)
            {
                _zoom = Mathf.Clamp(_zoom - Math.Sign(current.delta.y), 1, 6);
                current.Use();
                Repaint();
            }
        }

        private static int Even(int value) => value + (value & 1);

        /// <summary>Rebuilds open previews when the island's map or the world's art and code assets reimport.</summary>
        private sealed class Watcher : AssetPostprocessor
        {
            private static void OnPostprocessAllAssets(string[] imported, string[] deleted, string[] moved, string[] movedFrom)
            {
                foreach (var window in Resources.FindObjectsOfTypeAll<IslandPreviewWindow>())
                    if (imported.Any(window.Watches))
                        window.ScheduleRebuild();
            }
        }
    }
}
