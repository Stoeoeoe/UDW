using System.IO;
using UnityEditor;
using UnityEngine;

namespace Core.World.Editor
{
    [CustomEditor(typeof(BiomeDefinition))]
    public sealed class BiomeDefinitionEditor : UnityEditor.Editor
    {
        private SerializedProperty _id;
        private SerializedProperty _displayName;
        private SerializedProperty _climate;
        private SerializedProperty _surfacePalette;
        private SerializedProperty _cliffRockType;
        private SerializedProperty _atmosphereIds;
        private SerializedProperty _oceanProfile;
        private SerializedProperty _musicCue;
        private SerializedProperty _musicPreset;
        private SerializedProperty _sourcePath;
        private string _newAtmosphere = string.Empty;

        private void OnEnable()
        {
            _id = serializedObject.FindProperty("id");
            _displayName = serializedObject.FindProperty("displayName");
            _climate = serializedObject.FindProperty("climate");
            _surfacePalette = serializedObject.FindProperty("surfacePalette");
            _cliffRockType = serializedObject.FindProperty("cliffRockType");
            _atmosphereIds = serializedObject.FindProperty("atmosphereIds");
            _oceanProfile = serializedObject.FindProperty("oceanProfile");
            _musicCue = serializedObject.FindProperty("musicCue");
            _musicPreset = serializedObject.FindProperty("musicPreset");
            _sourcePath = serializedObject.FindProperty("sourcePath");
        }

        public override void OnInspectorGUI()
        {
            serializedObject.Update();
            var biome = (BiomeDefinition)target;
            var isImported = !string.IsNullOrEmpty(_sourcePath.stringValue);

            DrawHeader(biome, isImported);
            EditorGUILayout.Space(6);

            using (new EditorGUI.DisabledScope(isImported))
            {
                DrawCard("Identity", () =>
                {
                    EditorGUILayout.PropertyField(_id, new GUIContent("ID"));
                    EditorGUILayout.PropertyField(_displayName, new GUIContent("Display Name"));
                    EditorGUILayout.PropertyField(_climate, new GUIContent("Climate"));
                });

                EditorGUILayout.Space(6);
                DrawCard("Surface Palette", () =>
                {
                    DrawSurfaceRow("Sand / Beach", _surfacePalette.FindPropertyRelative("sand"), new Color(0.82f, 0.72f, 0.52f));
                    DrawSurfaceRow("Grass / Primary", _surfacePalette.FindPropertyRelative("grass"), new Color(0.36f, 0.56f, 0.30f));
                    DrawSurfaceRow("Dry Grass / Mid", _surfacePalette.FindPropertyRelative("dryGrass"), new Color(0.58f, 0.46f, 0.30f));
                    DrawSurfaceRow("Rock", _surfacePalette.FindPropertyRelative("rock"), new Color(0.38f, 0.38f, 0.42f));
                    DrawSurfaceRow("Dirt", _surfacePalette.FindPropertyRelative("dirt"), new Color(0.45f, 0.32f, 0.24f));
                });

                EditorGUILayout.Space(6);
                DrawCard("World & Mood", () =>
                {
                    EditorGUILayout.PropertyField(_cliffRockType, new GUIContent("Cliff Rock Type"));
                    EditorGUILayout.PropertyField(_oceanProfile, new GUIContent("Ocean Profile"));
                    EditorGUILayout.Space(4);
                    DrawAtmosphereChips(isImported);
                });

                EditorGUILayout.Space(6);
                DrawCard("Audio", () =>
                {
                    EditorGUILayout.PropertyField(_musicCue, new GUIContent("Music Cue"));
                    EditorGUILayout.PropertyField(_musicPreset, new GUIContent("Music Preset"));
                });
            }

            if (isImported)
            {
                EditorGUILayout.Space(8);
                EditorGUILayout.HelpBox(
                    "Synced from Vulcanus. Edit the source JSON in Vulcanus to update this preset.",
                    MessageType.Info);
                using (new EditorGUILayout.HorizontalScope())
                {
                    if (GUILayout.Button("Ping Source JSON", GUILayout.Height(24)))
                    {
                        var source = AssetDatabase.LoadMainAssetAtPath(_sourcePath.stringValue);
                        if (source) EditorGUIUtility.PingObject(source);
                    }
                    if (GUILayout.Button("Reveal in Explorer", GUILayout.Height(24)))
                    {
                        var full = Path.GetFullPath(_sourcePath.stringValue);
                        if (File.Exists(full)) EditorUtility.RevealInFinder(full);
                    }
                }
            }

            serializedObject.ApplyModifiedProperties();
        }

        private static void DrawHeader(BiomeDefinition biome, bool isImported)
        {
            var rect = GUILayoutUtility.GetRect(0, 56, GUILayout.ExpandWidth(true));
            var accent = PickAccent(biome.id, biome.displayName);
            EditorGUI.DrawRect(rect, new Color(0.14f, 0.14f, 0.16f));
            EditorGUI.DrawRect(new Rect(rect.x, rect.y, 4, rect.height), accent);

            var titleStyle = new GUIStyle(EditorStyles.boldLabel)
            {
                fontSize = 15,
                normal = { textColor = new Color(0.95f, 0.95f, 0.97f) },
            };
            var subStyle = new GUIStyle(EditorStyles.miniLabel)
            {
                normal = { textColor = new Color(0.68f, 0.70f, 0.74f) },
            };
            GUI.Label(new Rect(rect.x + 14, rect.y + 9, rect.width - 110, 22),
                string.IsNullOrEmpty(biome.displayName) ? biome.name : biome.displayName, titleStyle);
            GUI.Label(new Rect(rect.x + 14, rect.y + 31, rect.width - 110, 16),
                string.IsNullOrEmpty(biome.id) ? "No ID assigned" : biome.id, subStyle);

            var badgeText = string.IsNullOrEmpty(biome.climate) ? (isImported ? "SYNCED" : "LOCAL") : biome.climate.ToUpperInvariant();
            var badgeRect = new Rect(rect.xMax - 92, rect.y + 18, 80, 20);
            EditorGUI.DrawRect(badgeRect, new Color(accent.r, accent.g, accent.b, 0.22f));
            var badgeStyle = new GUIStyle(EditorStyles.miniBoldLabel)
            {
                alignment = TextAnchor.MiddleCenter,
                normal = { textColor = Color.Lerp(accent, Color.white, 0.35f) },
            };
            GUI.Label(badgeRect, badgeText, badgeStyle);
        }

        private static Color PickAccent(string id, string displayName)
        {
            var key = $"{id} {displayName}".ToLowerInvariant();
            if (key.Contains("hades") || key.Contains("hell")) return new Color(0.88f, 0.30f, 0.20f);
            if (key.Contains("volcan") || key.Contains("lava")) return new Color(0.95f, 0.56f, 0.20f);
            if (key.Contains("wild") || key.Contains("meadow") || key.Contains("forest")) return new Color(0.36f, 0.78f, 0.48f);
            return new Color(0.36f, 0.66f, 0.90f);
        }

        private static void DrawCard(string title, System.Action content)
        {
            var bg = new GUIStyle(EditorStyles.helpBox)
            {
                padding = new RectOffset(10, 10, 8, 8),
            };
            using (new EditorGUILayout.VerticalScope(bg))
            {
                EditorGUILayout.LabelField(title, EditorStyles.boldLabel);
                EditorGUILayout.Space(2);
                content();
            }
        }

        private static void DrawSurfaceRow(string label, SerializedProperty property, Color swatch)
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                var swatchRect = GUILayoutUtility.GetRect(12, 16, GUILayout.Width(12));
                swatchRect.y += 2;
                swatchRect.height = 12;
                EditorGUI.DrawRect(swatchRect, swatch);
                EditorGUILayout.PropertyField(property, new GUIContent(label));
            }
        }

        private void DrawAtmosphereChips(bool readOnly)
        {
            EditorGUILayout.LabelField("Atmospheres", EditorStyles.miniBoldLabel);
            if (_atmosphereIds.arraySize == 0)
            {
                EditorGUILayout.LabelField("None", EditorStyles.centeredGreyMiniLabel);
            }
            else
            {
                for (var i = 0; i < _atmosphereIds.arraySize; i++)
                {
                    var elem = _atmosphereIds.GetArrayElementAtIndex(i);
                    using (new EditorGUILayout.HorizontalScope())
                    {
                        EditorGUILayout.LabelField(elem.stringValue, EditorStyles.textField);
                        if (!readOnly && GUILayout.Button("×", GUILayout.Width(22)))
                        {
                            _atmosphereIds.DeleteArrayElementAtIndex(i);
                            break;
                        }
                    }
                }
            }
            if (!readOnly)
            {
                using (new EditorGUILayout.HorizontalScope())
                {
                    _newAtmosphere = EditorGUILayout.TextField(_newAtmosphere);
                    if (GUILayout.Button("Add", GUILayout.Width(48)) && !string.IsNullOrWhiteSpace(_newAtmosphere))
                    {
                        var idx = _atmosphereIds.arraySize;
                        _atmosphereIds.InsertArrayElementAtIndex(idx);
                        _atmosphereIds.GetArrayElementAtIndex(idx).stringValue = _newAtmosphere.Trim();
                        _newAtmosphere = string.Empty;
                    }
                }
            }
        }
    }
}
