// Run through Unity CLI's script eval from the project root. The scene and shader globals are restored on exit.
if (UnityEditor.EditorApplication.isPlayingOrWillChangePlaymode)
    throw new System.InvalidOperationException("Render the cliff contact sheet in Edit Mode.");

const int columns = 9;
const int rows = 10;
const int cellWidth = 9;
const int cellHeight = 10;
const int seed = 7481;
const int pixelsPerTile = 16;
const string art = "Assets/Core/World/Art/";
var maps = new Core.World.WorldMaps(columns * cellWidth, rows * cellHeight);

for (int arrangement = 0; arrangement < 81; arrangement++)
{
    int left = arrangement % columns * cellWidth + 1;
    int bottom = (rows - 1 - arrangement / columns) * cellHeight + 1;
    int levels = arrangement;
    for (int quadrant = 0; quadrant < 4; quadrant++, levels /= 3)
    {
        int cornerX = left + quadrant % 2 * 3;
        int cornerY = bottom + quadrant / 2 * 3;
        for (int y = 0; y < 3; y++)
        for (int x = 0; x < 3; x++)
        {
            if (x == (quadrant % 2 == 0 ? 0 : 2) && y == (quadrant < 2 ? 0 : 2)) continue;
            maps.Levels[maps.Index(cornerX + x, cornerY + y)] = levels % 3;
        }
    }
}

for (int example = 0; example < columns; example++)
{
    int left = example * cellWidth + 1;
    int slope = example / 3;
    int profile = example % 3;
    for (int y = 1; y <= 6; y++)
    for (int x = 0; x < 7; x++)
    {
        if ((y == 1 || y == 6) && (x == 0 || x == 6)) continue;
        bool raised = slope == 0 ? y >= 3 : slope == 1 ? x >= 3 : x <= 3;
        int level = raised ? 1 : 0;
        if (profile == 1 && raised && (slope == 0 ? y >= 5 : slope == 1 ? x >= 5 : x <= 1)) level = 2;
        if (profile == 2 && raised && (slope == 0 ? x <= 1 : y >= 5)) level = 2;
        maps.Levels[maps.Index(left + x, y)] = level;
    }
    if (slope == 0) maps.AddNorthRamp(left + 3, 2);
    else maps.Slopes[maps.Index(left + (slope == 1 ? 2 : 4), 3)] = slope == 1 ? Core.World.TileSlope.RisesEast : Core.World.TileSlope.RisesWest;
}

var materials = new Core.World.GroundMaterialMap(maps.Width, maps.Height);
for (int y = 0; y < materials.Height; y++)
for (int x = 0; x < materials.Width; x++)
{
    float noise = UnityEngine.Mathf.PerlinNoise(x * 0.091f + 61, y * 0.091f + 42);
    var material = noise > 0.68f ? Core.World.GroundMaterial.ForestFloor :
        noise < 0.28f ? Core.World.GroundMaterial.Dirt : Core.World.GroundMaterial.Grass;
    materials.Set(x, y, material);
}

var scene = UnityEditor.SceneManagement.EditorSceneManager.NewPreviewScene();
var textureGlobals = new[] { "_PixelShadowMap", "_PixelLevelMap", "_PixelOccluderMap" };
var vectorGlobals = new[] { "_WorldOrigin", "_PixelShadowMarch", "_PixelSunDirection", "_PixelAwayTint", "_PixelShadowTint" };
var oldTextures = System.Array.ConvertAll(textureGlobals, name => UnityEngine.Shader.GetGlobalTexture(name));
var oldVectors = System.Array.ConvertAll(vectorGlobals, name => UnityEngine.Shader.GetGlobalVector(name));
int width = maps.Width * pixelsPerTile, height = maps.Height * pixelsPerTile;
var target = new UnityEngine.RenderTexture(width, height, 24) { filterMode = UnityEngine.FilterMode.Point };
var image = new UnityEngine.Texture2D(width, height, UnityEngine.TextureFormat.RGB24, false);
var previousTarget = UnityEngine.RenderTexture.active;
try
{
    var root = new UnityEngine.GameObject("Cliff combinations preview");
    UnityEngine.SceneManagement.SceneManager.MoveGameObjectToScene(root, scene);
    var heights = new Core.World.TerrainHeightField(maps, seed);
    var palette = UnityEditor.AssetDatabase.LoadAssetAtPath<Core.World.TerrainPalette>(art + "Ground/TerrainPalette.asset");
    var definition = UnityEditor.AssetDatabase.LoadAssetAtPath<Core.World.CliffDefinition>(art + "RockCliff.asset");
    UnityEngine.Material Material(string name) => UnityEditor.AssetDatabase.LoadAssetAtPath<UnityEngine.Material>(art + name + ".mat");
    using var look = new Core.World.WorldLook(maps, new Core.World.OccluderField(maps), new UnityEngine.Vector2(0.65f, -0.35f),
        new UnityEngine.Color(0.81f, 0.83f, 0.9f), new UnityEngine.Color(0.65f, 0.7f, 0.82f));
    using var scenery = new Core.World.Scenery(maps, UnityEngine.Vector2.zero, root.transform);
    var canvas = new Core.World.GroundCanvas(materials, maps, heights, palette, seed);
    var land = scenery.CreateLand(heights, materials, canvas, Material("PixelLand"));
    scenery.CreateCliffs(land, heights, definition, Material("PixelCliff"), Material("PixelCliffShadow"), 1);

    var cameraObject = new UnityEngine.GameObject("Cliff combinations camera", typeof(UnityEngine.Camera));
    UnityEngine.SceneManagement.SceneManager.MoveGameObjectToScene(cameraObject, scene);
    var camera = cameraObject.GetComponent<UnityEngine.Camera>();
    camera.enabled = false;
    camera.scene = scene;
    camera.orthographic = true;
    camera.allowMSAA = false;
    camera.clearFlags = UnityEngine.CameraClearFlags.SolidColor;
    camera.backgroundColor = UnityEngine.Color.black;
    var pipeline = UnityEngine.Rendering.GraphicsSettings.currentRenderPipeline;
    var renderers = new UnityEditor.SerializedObject(pipeline).FindProperty("m_RendererDataList");
    var lowResRenderer = UnityEditor.AssetDatabase.LoadMainAssetAtPath("Assets/Settings/LowResRenderer.asset");
    int rendererIndex = -1;
    for (int i = 0; i < renderers.arraySize; i++)
        if (renderers.GetArrayElementAtIndex(i).objectReferenceValue == lowResRenderer) rendererIndex = i;
    if (rendererIndex < 0) throw new System.InvalidOperationException("The pixel-world renderer is missing from the active URP asset.");
    UnityEngine.Rendering.Universal.CameraExtensions.GetUniversalAdditionalCameraData(camera).SetRenderer(rendererIndex);
    Core.World.LowResCamera.Aim(camera, new UnityEngine.Vector2(maps.Width * 0.5f, maps.Height * 0.5f), width, height, 128);
    camera.targetTexture = target;
    camera.Render();
    UnityEngine.RenderTexture.active = target;
    image.ReadPixels(new UnityEngine.Rect(0, 0, width, height), 0, 0);
    image.Apply();
    System.IO.File.WriteAllBytes("Temp/cliff-combinations-render.png", UnityEngine.ImageConversion.EncodeToPNG(image));
    return $"Rendered {width} × {height} pixels with the game’s terrain and cliff shaders.";
}
finally
{
    UnityEngine.RenderTexture.active = previousTarget;
    UnityEngine.Object.DestroyImmediate(target);
    UnityEngine.Object.DestroyImmediate(image);
    UnityEditor.SceneManagement.EditorSceneManager.ClosePreviewScene(scene);
    for (int i = 0; i < textureGlobals.Length; i++) UnityEngine.Shader.SetGlobalTexture(textureGlobals[i], oldTextures[i]);
    for (int i = 0; i < vectorGlobals.Length; i++) UnityEngine.Shader.SetGlobalVector(vectorGlobals[i], oldVectors[i]);
}
