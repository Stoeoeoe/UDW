// The part of a map's baked rock (RockBakeImporter) that stands under the sea, drawn over the water: the water takes its
// colour and hides it the deeper it lies, until the sea is all that shows.
Shader "World/SunkenRock"
{
    Properties
    {
        [NoScaleOffset] _MainTex ("Colour", 2D) = "white" {}
        _SeaLevel ("The sea's surface, in levels", Float) = 0
        _Reach ("Levels under the surface where the rock is lost to sight", Float) = 0.5
        _ShallowTint ("Tint just under the surface (alpha: how clearly the rock shows)", Color) = (0.55, 0.85, 0.92, 0.9)
        _DeepTint ("Tint where it is lost to sight", Color) = (0.12, 0.42, 0.7, 0)
    }

    SubShader
    {
        Tags { "RenderType" = "Transparent" "RenderPipeline" = "UniversalPipeline" "Queue" = "Transparent+1" }
        Blend SrcAlpha OneMinusSrcAlpha
        ZWrite Off
        Cull Off

        Pass
        {
            Name "PixelSunkenRock"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "World.hlsl"

            TEXTURE2D(_MainTex);

            CBUFFER_START(UnityPerMaterial)
                float _SeaLevel, _Reach;
                half4 _ShallowTint, _DeepTint;
            CBUFFER_END

            struct Attributes
            {
                float4 positionOS : POSITION;
                float2 uv : TEXCOORD0;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv : TEXCOORD0;
                float3 positionWS : TEXCOORD1;
            };

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                output.positionCS = TransformWorldToHClip(output.positionWS);
                output.uv = input.uv;
                return output;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                half4 color = PixelLoad(_MainTex, input.uv);
                float depth = _SeaLevel + input.positionWS.z;
                clip(min(color.a - 0.5, min(depth, _Reach - depth)));
                half4 water = lerp(_ShallowTint, _DeepTint, depth / _Reach);
                return half4(PixelDaylit(color.rgb * water.rgb, input.positionWS), water.a);
            }
            ENDHLSL
        }
    }
}
