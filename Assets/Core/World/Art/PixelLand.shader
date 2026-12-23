// Draws all of a generated world's land from its height field (TerrainHeightField, levels at 16 texels per tile). It is
// drawn on one flat quad covering the land's screen area: each pixel walks the height field along its view ray, from
// the nearest ground towards the farthest, and shows the first surface it meets. Because the projection puts height h at
// ground (x, y) on screen at (x, y + h), the pixel at screen texel (x, s) looks at ground texels (x, s - k) at height k:
// the first one standing at least k texels tall is visible. If it stands exactly k tall the pixel shows its top and
// writes its depth.
//
// Tops take their colour from the painted ground (GroundPainter), which holds every material, variant and border. The
// cliffs are meshes (CliffMeshBuilder) drawn in front of the land; where the height field would show a south face, the
// land fills it with the ground in front of it, set back in depth behind any wall nearby, so a gap between the mesh and
// the height field never shows stray rock. North ramps on paved ground (gravel or cobblestone) are drawn as stone steps:
// a dark riser with a shadow line at its foot, a light nosing, then the tread. Under the sea the ground becomes seabed.
// Everything is traced for cast shadow through the height field and the occluders.
Shader "World/Land"
{
    Properties
    {
        [NoScaleOffset] _HeightMap ("Height field (set at runtime)", 2D) = "black" {}
        [NoScaleOffset] _MaterialMap ("Material map (set at runtime)", 2D) = "black" {}
        [NoScaleOffset] _PaintedGround ("Painted ground (set at runtime)", 2D) = "white" {}
        [NoScaleOffset] _PaintedEmission ("Painted emission (optional)", 2D) = "black" {}
        _HasPaintedEmission ("Has painted emission", Float) = 0
        _TopLevel ("Highest level (set at runtime)", Float) = 0
        _SeaLevel ("Sea level in levels, or below 0 without a sea (set at runtime)", Float) = -1
        _GrassSwayPixels ("Seagrass tip travel (pixels)", Range(0, 6)) = 3
        _GrassSwayPeriod ("Seagrass sway period (seconds)", Range(1, 12)) = 3.8
        _SeabedTint ("Seabed depth tint", Color) = (0.52, 0.92, 0.91, 1)
        _LipTint ("Stair nosing tint", Color) = (1.35, 1.35, 1.2, 1)
        _OutlineTint ("Stair riser foot tint", Color) = (0.32, 0.34, 0.5, 1)
    }

    SubShader
    {
        Tags { "RenderType" = "Opaque" "RenderPipeline" = "UniversalPipeline" "Queue" = "Geometry" }

        Pass
        {
            Name "PixelLand"
            Tags { "LightMode" = "UniversalForward" }
            ZWrite On

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "World.hlsl"

            // Must match GroundMaterialMap.CellsPerTile.
            #define CELLS_PER_TILE 4
            #define TEXELS_PER_CELL (16 / CELLS_PER_TILE)
            // Height differences up to this many texels per texel of distance are ramps, not drops: a ramp climbs at most
            // one texel per texel.
            #define STEP 1.5
            // Paved materials (GroundMaterial.Gravel and Cobblestone), whose north ramps are drawn as stairs.
            #define MATERIAL_GRAVEL 3
            #define MATERIAL_COBBLESTONE 7
            // Texels of height each stair step climbs.
            #define STAIR_RISE 4

            TEXTURE2D(_HeightMap);
            TEXTURE2D(_MaterialMap);
            TEXTURE2D(_PaintedGround);
            TEXTURE2D(_PaintedEmission);
            float _HasPaintedEmission;
            float _TopLevel;
            float _SeaLevel;
            float _GrassSwayPixels, _GrassSwayPeriod;
            half4 _SeabedTint;
            half4 _LipTint;
            half4 _OutlineTint;

            struct Attributes
            {
                float4 positionOS : POSITION;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 positionWS : TEXCOORD0;
            };

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                output.positionCS = TransformWorldToHClip(output.positionWS);
                return output;
            }

            int2 MapTexels()
            {
                uint width, height;
                _HeightMap.GetDimensions(width, height);
                return int2(width, height);
            }

            // Height in texels of a ground texel; outside the maps counts as nothing (-1).
            float HeightAt(int2 texel)
            {
                int2 size = MapTexels();
                if (texel.x < 0 || texel.y < 0 || texel.x >= size.x || texel.y >= size.y) return -1;
                return LOAD_TEXTURE2D(_HeightMap, texel).r * 16;
            }

            // Like HeightAt, but outside the maps repeats the nearest edge texel, so the map border draws no edge art.
            float HeightNear(int2 texel)
            {
                int2 size = MapTexels();
                return LOAD_TEXTURE2D(_HeightMap, clamp(texel, int2(0, 0), size - 1)).r * 16;
            }

            // Cells outside the map repeat the nearest edge cell.
            int MaterialAt(int2 cell)
            {
                uint width, height;
                _MaterialMap.GetDimensions(width, height);
                cell = clamp(cell, int2(0, 0), int2(width - 1, height - 1));
                return (int)round(LOAD_TEXTURE2D(_MaterialMap, cell).r * 255);
            }

            // Whether a point (ground texel, height in texels) is in cast shadow: marches towards the sun through the
            // height field and the occluders until the ray rises above the highest land.
            bool InShadow(float2 ground, float height)
            {
                float step = _PixelShadowMarch.w;
                if (step <= 0) return false;
                // One texel of height per step; the sun moves the ray across the ground by shadowPerLevel per level.
                float2 shift = -_PixelShadowMarch.xy;
                float top = max(_TopLevel * 16, _PixelShadowMarch.z * 16);
                [loop]
                for (float rise = 1; height + rise < top; rise += 1)
                {
                    float2 at = ground + shift * rise;
                    int2 texel = int2(floor(at));
                    if (HeightNear(texel) > height + rise) return true;
                    float2 occluder = LOAD_TEXTURE2D(_PixelOccluderMap, texel).rg * 16;
                    if (height + rise > occluder.x && height + rise < occluder.y) return true;
                }
                return false;
            }

            // Whether a ground texel lies on a ramp rising north (TileSlope.RisesNorthLower or RisesNorthUpper).
            bool OnNorthRamp(int2 ground)
            {
                int slope = (int)round(LOAD_TEXTURE2D(_PixelLevelMap, ground >> 4).g * 255);
                return slope == 1 || slope == 2;
            }

            // A stone step texel. A north ramp climbs half a texel per ground texel and shows one and a half screen
            // rows per ground texel, so each screen row climbs a third of a texel: the height under this pixel is the
            // texel's height less a third of how far the pixel lies below its top.
            half3 StairColor(half3 stone, float height, float below)
            {
                float climbed = height - below / 3;
                float phase = frac(climbed / STAIR_RISE);
                if (phase < 0.09) return stone * _OutlineTint.rgb;
                if (phase < 0.34) return stone * _PixelAwayTint.rgb;
                if (phase < 0.42) return saturate(stone * _LipTint.rgb);
                return stone;
            }

            float BedNoise(float2 p)
            {
                int2 c = int2(floor(p));
                float2 f = smoothstep(0, 1, frac(p));
                return lerp(lerp(PixelHash(c), PixelHash(c + int2(1, 0)), f.x),
                    lerp(PixelHash(c + int2(0, 1)), PixelHash(c + 1), f.x), f.y);
            }

            float GrassRow(float x, int row)
            {
                int2 cell = int2(floor(x), row);
                return lerp(PixelHash(cell), PixelHash(cell + int2(1, 0)), smoothstep(0, 1, frac(x)));
            }

            float Seagrass(float2 ground, float shoal, float submerged)
            {
                float2 blade = float2((ground.x + ground.y * 0.32) / 1.8, ground.y / 7);
                int row = (int)floor(blade.y);
                float height = frac(blade.y);
                // Passing surges bend neighbouring fronds together, strongest over the shallow shelf.
                float phase = _Time.y * (6.2831853 / _GrassSwayPeriod) - ground.x * 0.055 + row * 0.31;
                float surge = 0.66 + 0.34 * sin(phase * 0.38 + shoal * 3);
                float current = sin(phase + shoal) * surge * lerp(1, 0.65, submerged);
                float offset = (_GrassSwayPixels / 1.8) * smoothstep(0, 0.8, height) * current;
                // Keep the moving tip visible until its tapered end, with the following root underneath.
                float frond = GrassRow(blade.x - offset, row) * (1 - smoothstep(0.74, 1, height));
                return max(frond, GrassRow(blade.x, row + 1) * smoothstep(0.68, 1, height));
            }

            // The pale sand continues under water. As it drops away, scoured sand channels
            // alternate with rocky, weed-covered patches anchored to the seabed.
            half3 Seabed(int2 ground, float waterColumn, half3 sand)
            {
                float submerged = smoothstep(2, 12, waterColumn);
                float shoal = BedNoise(ground / float2(29, 17)) * 0.67
                    + BedNoise(ground / 8.5 + 13) * 0.33;
                float corrugation = sin(ground.y * 0.92 + ground.x * 0.19 + shoal * 12);
                half3 bed = sand * lerp(half3(1, 1, 1), _SeabedTint.rgb, submerged);
                bed *= 1 + submerged * (0.11 * corrugation + 0.24 * (shoal - 0.5));
                float ledge = shoal + 0.10 * (BedNoise(ground / 3.0) - 0.5);
                float stone = smoothstep(0.54, 0.61, ledge) * submerged;
                float facet = BedNoise(ground / float2(4, 2.8));
                // Pale limestone shelves, broken by diagonal joints and darker pockets of grass.
                float strata = frac(ground.y / 13.0 + ground.x / 32.0 + shoal * 1.7 + facet * 0.14);
                half3 rock = bed * lerp(half3(0.64, 0.76, 0.72), half3(1.16, 1.10, 0.96), facet);
                rock *= strata < 0.12 ? 0.63 : (strata < 0.22 ? 1.14 : 1);
                // A few rounded pebbles sit where the outcrops give way to sand.
                int2 cell = int2(floor(ground / 8.0));
                float seed = PixelHash(cell);
                float2 pebble = frac(ground / 8.0) * 8 - float2(2.5 + seed * 2, 3 + PixelHash(cell + 14) * 2);
                float radius = dot(pebble * float2(0.64, 0.88), pebble * float2(0.64, 0.88));
                if (seed > 0.66 && radius < 1 && ledge > 0.39)
                    bed *= lerp(1, pebble.y > 0 ? 1.19 : 0.68, smoothstep(1, 5, waterColumn));
                float weed = smoothstep(0.61, 0.73, ledge) * smoothstep(0.25, 0.64, Seagrass(ground, shoal, submerged));
                return lerp(bed, rock * (1 - weed * half3(0.66, 0.44, 0.54)), stone);
            }

            half3 CoastalGrass(int2 ground, half4 painted)
            {
                // Leave room within each cell for the exaggerated swing while the roots stay fixed.
                const int2 cellSize = int2(24, 13);
                int2 cell = int2(floor(ground / float2(cellSize)));
                if (PixelHash(cell + 47) < 0.25) return painted.rgb;
                int2 root = cell * cellSize + int2(5 + floor(3 * PixelHash(cell + 61)), 2 + floor(3 * PixelHash(cell + 82)));
                int2 fromRoot = ground - root;
                if (fromRoot.y < 0 || fromRoot.y > 8 || abs(fromRoot.x) > 14) return painted.rgb;
                float exposure = LOAD_TEXTURE2D(_PaintedGround, clamp(root, int2(0, 0), MapTexels() - 1)).a;
                float height = fromRoot.y / 8.0;
                float bend = round(11 * CoastalGust(root, _Time.y) * saturate(exposure * 2.3) * height * height);
                float x = fromRoot.x - bend;
                float spread = floor((fromRoot.y + 1) / 2.0);
                bool blade = x == 0 || (fromRoot.y < 6 && x == -spread) || (fromRoot.y < 8 && x == spread);
                half3 grass = painted.rgb * lerp(half3(0.5, 0.66, 0.46), half3(1.55, 1.48, 0.89), height);
                return lerp(painted.rgb, grass, blade ? saturate(min(painted.a, exposure) * 2.3) : 0);
            }

            half3 TopColor(int2 ground, float height, float below)
            {
                half4 painted = LOAD_TEXTURE2D(_PaintedGround, clamp(ground, int2(0, 0), MapTexels() - 1));
                half3 color = painted.rgb;
                // The beach's sand runs on down the sloping shelf under the sea.
                if (height < _SeaLevel * 16) return Seabed(ground, _SeaLevel * 16 - height, color);
                if (_SeaLevel >= 0 && painted.a > 0) color = CoastalGrass(ground, painted);
                int material = MaterialAt(ground / TEXELS_PER_CELL);
                bool stairs = (material == MATERIAL_GRAVEL || material == MATERIAL_COBBLESTONE) && OnNorthRamp(ground);
                return stairs ? StairColor(color, height, below) : color;
            }

            half4 Fragment(Varyings input, out float depth : SV_Depth) : SV_Target
            {
                // The quad lies at height 0, so its world position is the screen position.
                int2 screenTexel = int2(floor((input.positionWS.xy - _WorldOrigin.xy) * 16));
                int highest = (int)ceil(_TopLevel * 16);
                int2 ground = int2(0, 0);
                float height = 0;
                float below = 0;
                bool found = false;
                // From the nearest candidate (highest, farthest south) to the farthest (on the ground at the pixel).
                [loop]
                for (int k = highest; k >= 0; k--)
                {
                    int2 candidate = int2(screenTexel.x, screenTexel.y - k);
                    float h = HeightAt(candidate);
                    if (h < k) continue;
                    ground = candidate;
                    height = h;
                    below = h - k;
                    found = true;
                    break;
                }

                if (!found) discard;

                // A texel standing taller than the pixel shows its south face, unless the ground south of it rises
                // with it, as on a ramp climbing north: then it is still the top.
                bool top = below < 1 || HeightNear(ground - int2(0, 1)) > height - STEP;
                // The point shown: a top texel's centre, or the face's point on the south border of its column.
                float3 positionWS = top
                    ? float3(_WorldOrigin.xy + (ground + 0.5) / 16, -height / 16)
                    : float3(_WorldOrigin.xy + float2(ground.x + 0.5, ground.y) / 16, -(height - below + 0.5) / 16);
                // A face only fills gaps behind the cliff meshes: it sits six texels deeper, behind any wall near it, as cliff
                // outlines stray up to four texels from the height field.
                if (!top) positionWS.y += 6.0 / 16;
                float4 clip = TransformWorldToHClip(positionWS);
                depth = clip.z / clip.w;

                // A face shows the ground at its foot, shadowed like that ground, so where it peeks past a wall no stray
                // rock shows.
                int2 shown = top ? ground : ground - int2(0, 1);
                float shownHeight = top ? height : HeightNear(shown);
                half3 color = TopColor(shown, shownHeight, top ? below : 0);
                float shadowHeight = shownHeight;
                float2 shadowGround = shown + 0.5;
                half emission = _HasPaintedEmission > 0.5
                    ? LOAD_TEXTURE2D(_PaintedEmission, clamp(shown, int2(0, 0), MapTexels() - 1)).r
                    : 0;
                if (InShadow(shadowGround, shadowHeight))
                    color = lerp(color * _PixelShadowTint.rgb, color, emission);
                return half4(PixelDaylitEmissive(color, input.positionWS, emission, 2.2), 1);
            }
            ENDHLSL
        }
    }
}
