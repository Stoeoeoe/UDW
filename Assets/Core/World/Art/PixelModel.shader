// Lights a live 3D model (not a house) as pixel art: the texture, three light steps by how much the surface faces the sun
// (lit, half, away), then the world's cast shadows, and lines where the surface turns edge-on to the camera, so folds
// inside the silhouette (ears, brow, nose) are drawn. It is drawn by ModelSprite's capture camera at a higher resolution than the
// world, which shrinks it and adds the outer outline (World/Model Sprite).
Shader "World/Model"
{
    Properties
    {
        _BaseMap ("Texture", 2D) = "white" {}
        _Tint ("Tint", Color) = (1, 1, 1, 1)

        [Header(Light)]
        _HalfBelow ("Half tone below this sun facing", Range(-1, 1)) = 0.55
        _AwayBelow ("Away tone below this sun facing", Range(-1, 1)) = 0.15
        _HalfStrength ("How far the half tone goes towards the away tint", Range(0, 1)) = 0.5

        [Header(Inner lines)]
        _InnerLine ("Inner lines where the surface turns edge-on (0 = none)", Range(0, 1)) = 0
        _LineColor ("Line colour", Color) = (0.12, 0.07, 0.06, 1)
    }

    SubShader
    {
        Tags { "RenderType" = "Opaque" "RenderPipeline" = "UniversalPipeline" "Queue" = "Geometry" }

        Pass
        {
            Name "PixelModel"
            Tags { "LightMode" = "UniversalForward" }
            Cull Back

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "World.hlsl"

            TEXTURE2D(_BaseMap);
            SAMPLER(sampler_BaseMap);

            CBUFFER_START(UnityPerMaterial)
                float4 _BaseMap_ST;
                half4 _Tint, _LineColor;
                float _HalfBelow, _AwayBelow, _HalfStrength, _InnerLine;
            CBUFFER_END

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
                output.uv = TRANSFORM_TEX(input.uv, _BaseMap);
                return output;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                half3 color = SAMPLE_TEXTURE2D(_BaseMap, sampler_BaseMap, input.uv).rgb * _Tint.rgb;

                float3 normal = normalize(input.normalWS);
                if (TransformWorldToViewDir(normal, true).z < _InnerLine) return half4(PixelDaylit(_LineColor.rgb, input.positionWS), 1);
                float facing = dot(normal, _PixelSunDirection.xyz);
                if (facing <= _AwayBelow)
                    color *= _PixelAwayTint.rgb;
                else if (PixelFacesShadowLight(normal) && PixelInShadowAt(input.positionWS + normal * 0.125))
                    color *= _PixelShadowTint.rgb;
                else if (facing <= _HalfBelow)
                    color *= lerp(half3(1, 1, 1), _PixelAwayTint.rgb, _HalfStrength);
                return half4(PixelDaylit(color, input.positionWS), 1);
            }
            ENDHLSL
        }
    }
}
