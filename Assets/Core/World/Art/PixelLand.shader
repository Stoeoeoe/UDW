// Draws all of a generated world's land, tops and cliff faces, from its height field (TerrainHeightField, levels at 16
// texels per tile). It is drawn on one flat quad covering the land's screen area: each pixel walks the height field
// along its view ray, from the nearest ground towards the farthest, and shows the first surface it meets. Because the
// projection puts height h at ground (x, y) on screen at (x, y + h), the pixel at screen texel (x, s) looks at ground
// texels (x, s - k) at height k: the first one standing at least k texels tall is visible. If it stands exactly k tall
// the pixel shows its top; if it stands taller the pixel shows its south face, so faces follow any outline, straight or
// diagonal, one texel per pixel. The pixel writes the depth of what it shows.
//
// Tops take their material from the material map (stacked with ragged borders, see GroundMaterialMap) and their texels
// from the ground sheet by screen texel. Faces take the cliff sheet: its top face along the top edge, its body below.
// Edge art in the style of top-down cliff tilesets marks the height changes on the tops: a dark outline and a light lip
// along drops to the north, east and west (measured as distances, so corners round off), a one-texel lip above a south
// face, a rock band with a dark outer line where lower ground meets higher ground to its east or west (the projection
// shows those faces edge-on), and a shadow band at the foot of a face. North ramps on paved ground (gravel or
// cobblestone) are drawn as stone steps: a dark riser with a shadow line at its foot, a light nosing, then the tread. Light is stepped: faces whose higher side is to
// the west take the away tint, and everything is traced for cast shadow through the height field and the occluders.
Shader "World/Land"
{
    Properties
    {
        [NoScaleOffset] _HeightMap ("Height field (set at runtime)", 2D) = "black" {}
        [NoScaleOffset] _MaterialMap ("Material map (set at runtime)", 2D) = "black" {}
        [NoScaleOffset] _GroundTiles ("Ground sheet (set at runtime)", 2D) = "white" {}
        [NoScaleOffset] _CliffTiles ("Cliff sheet (set at runtime)", 2D) = "white" {}
        _TopLevel ("Highest level (set at runtime)", Float) = 0
        _SeaLevel ("Sea level in levels, or below 0 without a sea (set at runtime)", Float) = -1
        _GrassSwayPixels ("Seagrass tip travel (pixels)", Range(0, 6)) = 3
        _GrassSwayPeriod ("Seagrass sway period (seconds)", Range(1, 12)) = 3.8
        _RimTint ("Rim tint (material borders over lower materials)", Color) = (0.72, 0.74, 0.86, 1)
        _LipTint ("Lip tint (top of a drop)", Color) = (1.35, 1.35, 1.2, 1)
        _OutlineTint ("Outline tint (border of a drop)", Color) = (0.32, 0.34, 0.5, 1)
        _EdgeMarks ("Edge art on tops (0 where cliff meshes draw it)", Float) = 1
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

            // Must match GroundMaterialMap.CellsPerTile and the number of GroundMaterial values.
            #define CELLS_PER_TILE 4
            #define TEXELS_PER_CELL (16 / CELLS_PER_TILE)
            #define MATERIAL_COUNT 8
            // Must match Scenery.GroundTileVariations.
            #define VARIATIONS 4
            // Texels a material reaches into a neighbouring cell stacked lower, at most.
            #define REACH 2.5
            // Widths in texels of the edge art: the lip includes the outline, the side band its outer line.
            #define LIP_TEXELS 3
            #define SIDE_TEXELS 6
            #define FOOT_TEXELS 3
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
            TEXTURE2D(_GroundTiles);
            TEXTURE2D(_CliffTiles);
            float _TopLevel;
            float _SeaLevel;
            float _GrassSwayPixels, _GrassSwayPeriod;
            half4 _RimTint;
            half4 _LipTint;
            half4 _OutlineTint;
            float _EdgeMarks;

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

            // The material covering a ground texel.
            int MaterialAtTexel(int2 texel)
            {
                int2 cell = int2(floor(float2(texel) / TEXELS_PER_CELL));
                int material = MaterialAt(cell);
                // Two-texel bumps with a one-texel nudge keep the border ragged but chunky.
                float reach = REACH * (0.65 * PixelHash(texel >> 1) + 0.35 * PixelHash(texel + 7919));
                float2 center = texel + 0.5;
                [unroll]
                for (int dy = -1; dy <= 1; dy++)
                [unroll]
                for (int dx = -1; dx <= 1; dx++)
                {
                    int neighbour = MaterialAt(cell + int2(dx, dy));
                    if (neighbour <= material) continue;
                    float2 low = (cell + int2(dx, dy)) * TEXELS_PER_CELL;
                    float2 gap = max(max(low - center, center - (low + TEXELS_PER_CELL)), 0);
                    if (length(gap) < reach) material = neighbour;
                }
                return material;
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
            half3 StairColor(int2 screenTexel, float height, float below)
            {
                float climbed = height - below / 3;
                float phase = frac(climbed / STAIR_RISE);
                int2 atlas = int2(0, (MATERIAL_COUNT - 1 - MATERIAL_COBBLESTONE) * 16) + (screenTexel & 15);
                half3 stone = LOAD_TEXTURE2D(_GroundTiles, atlas).rgb;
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

            float Seagrass(float2 ground)
            {
                float2 blade = float2((ground.x + ground.y * 0.32) / 1.8, ground.y / 7);
                int row = (int)floor(blade.y);
                float height = frac(blade.y);
                float current = sin(_Time.y * (6.2831853 / _GrassSwayPeriod) - ground.x * 0.055 + row * 0.31);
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
                half3 bed = sand * lerp(half3(1, 1, 1), half3(0.20, 0.90, 0.99), submerged);
                bed *= 1 + submerged * (0.11 * corrugation + 0.24 * (shoal - 0.5));
                float ledge = shoal + 0.10 * (BedNoise(ground / 3.0) - 0.5);
                float stone = smoothstep(0.54, 0.61, ledge) * submerged;
                float facet = BedNoise(ground / float2(4, 2.8));
                half3 rock = bed * (facet > 0.57 ? half3(0.71, 0.77, 0.69) : half3(0.39, 0.55, 0.53));
                float weed = smoothstep(0.61, 0.73, ledge) * smoothstep(0.25, 0.64, Seagrass(ground));
                return lerp(bed, rock * (1 - weed * half3(0.66, 0.44, 0.54)), stone);
            }

            half3 TopColor(int2 ground, int2 screenTexel, float height, float below)
            {
                int material = MaterialAtTexel(ground);
                // Carry the beach grain down the sloping shelf. Its speckles stay on the sand as the wash exposes it.
                bool shelf = height < _SeaLevel * 16;
                int2 artTexel = shelf ? ground + int2(0, 16) : screenTexel;
                int2 tile = artTexel >> 4;
                int variation = (int)(PixelHash(tile * 7 + material) * VARIATIONS) % VARIATIONS;
                int2 atlas = int2(variation * 16, (MATERIAL_COUNT - 1 - material) * 16) + (artTexel & 15);
                half3 color = LOAD_TEXTURE2D(_GroundTiles, atlas).rgb;
                if (shelf) return Seabed(ground, _SeaLevel * 16 - height, color);
                bool rim = MaterialAtTexel(ground + int2(1, 0)) < material || MaterialAtTexel(ground - int2(1, 0)) < material
                    || MaterialAtTexel(ground + int2(0, 1)) < material || MaterialAtTexel(ground - int2(0, 1)) < material;
                if (rim) color *= _RimTint.rgb;
                bool stairs = (material == MATERIAL_GRAVEL || material == MATERIAL_COBBLESTONE) && OnNorthRamp(ground);
                if (_EdgeMarks < 0.5) return stairs ? StairColor(screenTexel, height, below) : color;

                // Edge art. Drops: the nearest lower texel to the north, east or west (south drops show their face).
                float lip = 99;
                [unroll]
                for (int dy = -LIP_TEXELS; dy <= LIP_TEXELS; dy++)
                [unroll]
                for (int dx = -LIP_TEXELS; dx <= LIP_TEXELS; dx++)
                {
                    if (dy < 0 && abs(dx) <= -dy) continue;
                    if (dx == 0 && dy == 0) continue;
                    if (HeightNear(ground + int2(dx, dy)) < height - STEP * max(abs(dx), abs(dy))) lip = min(lip, length(float2(dx, dy)) - 0.5);
                }

                float wobble = PixelHash(ground >> 1);
                float lipWidth = LIP_TEXELS - (wobble < 0.25 ? 1 : 0);
                if (lip < 1) return color * _OutlineTint.rgb;
                if (lip < lipWidth) return saturate(color * _LipTint.rgb);
                if (HeightNear(ground - int2(0, 1)) < height - STEP) return saturate(color * _LipTint.rgb);

                // Higher ground beside the texel to the east or west: draw that cliff's side as a rock band.
                float sideWidth = SIDE_TEXELS + (wobble < 0.3 ? -1 : wobble > 0.75 ? 1 : 0);
                [unroll]
                for (int d = 1; d <= SIDE_TEXELS + 1; d++)
                {
                    if (d > sideWidth) break;
                    bool west = HeightNear(ground - int2(d, 0)) > height + STEP * d;
                    bool east = HeightNear(ground + int2(d, 0)) > height + STEP * d;
                    if (!west && !east) continue;
                    half3 rock = LOAD_TEXTURE2D(_CliffTiles, int2(16 + (screenTexel.x & 15), screenTexel.y & 15)).rgb;
                    if (d >= sideWidth) return rock * _OutlineTint.rgb;
                    return west ? rock * _PixelAwayTint.rgb : rock;
                }

                // Shadow band at the foot of a face to the north.
                [unroll]
                for (int f = 1; f <= FOOT_TEXELS; f++)
                    if (HeightNear(ground + int2(0, f)) > height + STEP * f) return color * _PixelShadowTint.rgb;

                if ((material == MATERIAL_GRAVEL || material == MATERIAL_COBBLESTONE) && OnNorthRamp(ground))
                    return StairColor(screenTexel, height, below);
                return color;
            }

            half3 FaceColor(int2 ground, int2 screenTexel, float below)
            {
                // Rows below the face's top edge: the top face covers the first sixteen, the body repeats beneath.
                int row = (int)floor(below) - 1;
                int column = screenTexel.x & 15;
                int2 texel = row < 16 ? int2(column, 15 - row) : int2(16 + column, 15 - (row & 15));
                half3 color = LOAD_TEXTURE2D(_CliffTiles, texel).rgb;
                // A face whose higher side lies to the west looks east, away from the light.
                if (HeightNear(ground - int2(1, 0)) > HeightNear(ground + int2(1, 0)) + STEP) color *= _PixelAwayTint.rgb;
                return color;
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
                // With cliff meshes the face only fills gaps: it sits six texels deeper, behind any wall near it, as cliff
                // outlines stray up to four texels from the height field.
                if (!top && _EdgeMarks < 0.5) positionWS.y += 6.0 / 16;
                float4 clip = TransformWorldToHClip(positionWS);
                depth = clip.z / clip.w;

                // With cliff meshes, faces are theirs: where the land's own face shows past a wall, it shows the ground at
                // its foot instead, so no stray rock peeks out.
                half3 color = top ? TopColor(ground, screenTexel, height, below)
                    : _EdgeMarks < 0.5 ? TopColor(ground - int2(0, 1), screenTexel, HeightNear(ground - int2(0, 1)), 0)
                    : FaceColor(ground, screenTexel, below);
                float shadowHeight = top ? height : height - below;
                float2 shadowGround = top ? ground + 0.5 : float2(ground.x + 0.5, ground.y - 0.1);
                // A face only filling a gap behind cliff meshes shows the ground in front of it, shadowed like that ground.
                if (!top && _EdgeMarks < 0.5)
                {
                    shadowGround = ground - int2(0, 1) + 0.5;
                    shadowHeight = HeightNear(ground - int2(0, 1));
                }
                if (InShadow(shadowGround, shadowHeight)) color *= _PixelShadowTint.rgb;
                return half4(color, 1);
            }
            ENDHLSL
        }
    }
}
