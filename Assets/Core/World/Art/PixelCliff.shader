// Draws cliff meshes (CliffMeshBuilder). Proof of concept. Walls take the cliff strip, by screen column and texels up the
// wall; caps take the ground a little further in like the land's tops do (material map and ground sheet by screen
// texel), with a light lip inside the outline strip drawn over their outermost texel. Walls are lit by the way they face
// and take no cast shadow; caps take the baked shadow like the land's tops.
Shader "World/Cliff"
{
    Properties
    {
        [NoScaleOffset] _Face ("Wall strip (set at runtime)", 2D) = "white" {}
        [NoScaleOffset] _Side ("Side rock (set at runtime)", 2D) = "white" {}
        [NoScaleOffset] _Body ("Body strip (set at runtime)", 2D) = "white" {}
        [NoScaleOffset] _Growth ("Growth over the top edge (set at runtime)", 2D) = "black" {}
        [NoScaleOffset] _MaterialMap ("Material map (set at runtime)", 2D) = "black" {}
        [NoScaleOffset] _GroundTiles ("Ground sheet (set at runtime)", 2D) = "white" {}
        _LipTint ("Lip tint (set at runtime)", Color) = (1.35, 1.35, 1.2, 1)
        _OutlineTint ("Outline tint (set at runtime)", Color) = (0.32, 0.34, 0.5, 1)
    }

    SubShader
    {
        Tags { "RenderType" = "Opaque" "RenderPipeline" = "UniversalPipeline" "Queue" = "Geometry" }

        Pass
        {
            Name "PixelCliff"
            Tags { "LightMode" = "UniversalForward" }
            Cull Off

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "World.hlsl"

            // Must match GroundMaterialMap and Scenery.GroundTileVariations, as in the land shader.
            #define CELLS_PER_TILE 4
            #define MATERIAL_COUNT 8
            #define VARIATIONS 4

            TEXTURE2D(_Face);
            TEXTURE2D(_Side);
            TEXTURE2D(_Body);
            TEXTURE2D(_Growth);
            TEXTURE2D(_MaterialMap);
            TEXTURE2D(_GroundTiles);
            half4 _LipTint;
            half4 _OutlineTint;

            struct Attributes
            {
                float4 positionOS : POSITION;
                float3 normalOS : NORMAL;
                float3 uv : TEXCOORD0;
                float2 sample : TEXCOORD1;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 uv : TEXCOORD0;
                float2 sample : TEXCOORD3;
                float3 positionWS : TEXCOORD1;
                float3 normalWS : TEXCOORD2;
            };

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                output.positionCS = TransformWorldToHClip(output.positionWS);
                output.normalWS = TransformObjectToWorldNormal(input.normalOS);
                output.uv = input.uv;
                output.sample = input.sample;
                return output;
            }

            // A strip's texel at a screen column and a row up the wall: the strip is made of 16 px wide blocks, one picked
            // at random for each 16 screen columns.
            half4 StripTexel(Texture2D strip, int screenX, float row)
            {
                uint width, height;
                strip.GetDimensions(width, height);
                int blocks = max(1, (int)width / 16);
                int block = (int)(PixelHash(int2(screenX >> 4, 7)) * blocks) % blocks;
                return LOAD_TEXTURE2D(strip, int2(block * 16 + (screenX & 15), clamp((int)floor(row), 0, (int)height - 1)));
            }

            // The side rock's texel at a screen texel: square blocks as tall as the texture, one picked at random per square.
            half3 SideTexel(int2 screenTexel)
            {
                uint width, height;
                _Side.GetDimensions(width, height);
                int size = (int)height;
                int blocks = max(1, (int)width / size);
                int2 square = int2(floor(float2(screenTexel) / size));
                int block = (int)(PixelHash(square * 3 + 11) * blocks) % blocks;
                return LOAD_TEXTURE2D(_Side, int2(block * size + (screenTexel.x & (size - 1)), screenTexel.y & (size - 1))).rgb;
            }

            // kind: 0 face strip, 2 plain side rock, 3 body strip (see CliffMeshBuilder).
            half3 WallColor(float2 uv, float3 positionWS, float3 normalWS, int kind)
            {
                // Columns by screen texel, as on the land, so the rock's pixels stay upright and unsqueezed on any curve.
                int2 screenTexel = int2(floor(float2(positionWS.x - _WorldOrigin.x, positionWS.y - _WorldOrigin.y - positionWS.z) * 16));
                // Walls turned east or west as far as they lean (CliffMeshBuilder) show as bands of side rock, laid out by
                // screen texel like the land's side bands, so a diagonal stretch keeps one look.
                float2 facing = normalize(normalWS.xy + float2(0, 0.0001));
                half3 color = kind == 2 || abs(facing.x) > 0.5 ? SideTexel(screenTexel)
                    : kind == 3 ? StripTexel(_Body, screenTexel.x, uv.y).rgb
                    : StripTexel(_Face, screenTexel.x, uv.y).rgb;
                // Growth hangs over the top edge of every wall but the lower ones of a tall cliff.
                if (kind != 3)
                {
                    half4 growth = StripTexel(_Growth, screenTexel.x, uv.y);
                    if (growth.a > 0.5) color = growth.rgb;
                }
                // Light in steps by the way the wall faces, as on the land: walls facing east are turned from the light. Walls
                // take no cast shadow: the shadow a cliff casts falls on the ground below it, which the land draws.
                return facing.x > 0.5 ? color * _PixelAwayTint.rgb : color;
            }

            half3 CapColor(float across, float3 positionWS, float2 sample)
            {
                float2 map = positionWS.xy - _WorldOrigin.xy;
                // The material comes from a little further in, so ground from below the drop never shows on the top.
                int2 ground = int2(floor(sample * 16));
                // Height shows as much higher on screen; the ground sheet is laid out by screen texel.
                int2 screenTexel = int2(floor(float2(map.x, map.y - positionWS.z) * 16));
                uint width, height;
                _MaterialMap.GetDimensions(width, height);
                int2 cell = clamp(ground / (16 / CELLS_PER_TILE), int2(0, 0), int2(width - 1, height - 1));
                int material = (int)round(LOAD_TEXTURE2D(_MaterialMap, cell).r * 255);
                int2 tile = screenTexel >> 4;
                int variation = (int)(PixelHash(tile * 7 + material) * VARIATIONS) % VARIATIONS;
                int2 atlas = int2(variation * 16, (MATERIAL_COUNT - 1 - material) * 16) + (screenTexel & 15);
                half3 color = LOAD_TEXTURE2D(_GroundTiles, atlas).rgb;
                // The outermost texel is left to the outline strip drawn over it.
                if (across >= 1) color = saturate(color * _LipTint.rgb);
                return PixelInCastShadow(positionWS.xy) ? color * _PixelShadowTint.rgb : color;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                half3 color = abs(input.uv.z - 1) < 0.5
                    ? CapColor(input.uv.y, input.positionWS, input.sample)
                    : WallColor(input.uv.xy, input.positionWS, normalize(input.normalWS), (int)round(input.uv.z));
                return half4(color, 1);
            }
            ENDHLSL
        }
    }
}
