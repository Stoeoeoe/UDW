// Draws the terrain atlas with stepped light: faces turned away from the sun take the away tint, tile tops inside
// the baked terrain shadows take the shadow tint, everything else keeps its texture color.
// Tops also mark where the terrain changes level next to them, so every border of a plateau reads as a step: west and
// east drops get a narrow side face inside the top (the projection shows those faces edge-on), a north drop a dark line,
// a south drop a light lip over its cliff face, and a top at the foot of a cliff a dark line along it.
Shader "PixelWorld/Terrain"
{
    Properties
    {
        [NoScaleOffset] _MainTex ("Terrain atlas", 2D) = "white" {}
        _LipTint ("Lip tint (south drops)", Color) = (1.35, 1.35, 1.2, 1)
        _OutlineTint ("Outline tint (outer edge of level changes)", Color) = (0.32, 0.34, 0.5, 1)
    }

    SubShader
    {
        Tags { "RenderType" = "Opaque" "RenderPipeline" = "UniversalPipeline" "Queue" = "Geometry" }

        Pass
        {
            Name "PixelTerrain"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "PixelWorld.hlsl"

            TEXTURE2D(_MainTex);
            half4 _LipTint;
            half4 _OutlineTint;

            // Widths in texels of the marks along level changes.
            #define SIDE_TEXELS 3
            #define LINE_TEXELS 1
            #define LIP_TEXELS 1
            #define FOOT_TEXELS 2

            #define EDGE_NONE 0
            #define EDGE_AWAY 1
            #define EDGE_SHADOW 2
            #define EDGE_LIP 3
            #define EDGE_OUTLINE 4

            float LevelOr(int2 tile, float fallback)
            {
                uint width, height;
                _PixelLevelMap.GetDimensions(width, height);
                if (tile.x < 0 || tile.y < 0 || tile.x >= (int)width || tile.y >= (int)height) return fallback;
                return LOAD_TEXTURE2D(_PixelLevelMap, tile).r * 255;
            }

            // How a top texel marks a level change next to its tile. Outside the maps counts as the same level.
            int TopEdge(float2 positionWS)
            {
                float2 map = positionWS - _PixelWorldOrigin.xy;
                int2 tile = int2(floor(map));
                int2 texel = int2(floor(frac(map) * 16));
                float own = LevelOr(tile, 0);
                float west = LevelOr(tile + int2(-1, 0), own);
                float east = LevelOr(tile + int2(1, 0), own);
                float north = LevelOr(tile + int2(0, 1), own);
                float south = LevelOr(tile + int2(0, -1), own);

                // The texel on the very border is the outline, the texels inside it the face or shadow.
                if (west < own && texel.x < SIDE_TEXELS) return texel.x == 0 ? EDGE_OUTLINE : EDGE_AWAY;
                if (east < own && texel.x >= 16 - SIDE_TEXELS) return texel.x == 15 ? EDGE_OUTLINE : EDGE_AWAY;
                if (north < own && texel.y >= 16 - LINE_TEXELS) return EDGE_OUTLINE;
                if (north > own && texel.y >= 16 - FOOT_TEXELS) return texel.y == 15 ? EDGE_OUTLINE : EDGE_SHADOW;
                if (south < own && texel.y < LIP_TEXELS) return EDGE_LIP;
                return EDGE_NONE;
            }

            struct Attributes
            {
                float4 positionOS : POSITION;
                float3 normalOS : NORMAL;
                float2 uv : TEXCOORD0;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv : TEXCOORD0;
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
                return output;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                half4 color = PixelLoad(_MainTex, input.uv);
                // Tops read the baked map; lit cliff faces trace towards the sun from just in front of the face.
                bool isTop = input.normalWS.z < -0.5;
                int edge = isTop ? TopEdge(input.positionWS.xy) : EDGE_NONE;
                if (edge == EDGE_AWAY)
                    color.rgb *= _PixelAwayTint.rgb;
                else if (edge == EDGE_SHADOW)
                    color.rgb *= _PixelShadowTint.rgb;
                else if (edge == EDGE_OUTLINE)
                    color.rgb *= _OutlineTint.rgb;
                else if (edge == EDGE_LIP)
                    color.rgb = saturate(color.rgb * _LipTint.rgb);
                else if (dot(input.normalWS, _PixelSunDirection.xyz) <= 0)
                    color.rgb *= _PixelAwayTint.rgb;
                else if (isTop ? PixelInCastShadow(input.positionWS.xy)
                               : PixelInShadowAt(input.positionWS + input.normalWS * 0.01))
                    color.rgb *= _PixelShadowTint.rgb;
                return half4(color.rgb, 1);
            }
            ENDHLSL
        }
    }
}
